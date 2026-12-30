#include "engine.hpp"
#include "effects.hpp"
#include "oscillator.hpp"
#include "wavetable.hpp"
#include <random>

namespace partia {
namespace {
template <class T> void clear(T& v) {
  std::fill(v.begin(), v.end(), 0);
}
struct NoiseBank {
  std::array<double, 9> prev{}, z1{}, z2{};
  uint32_t seed = 1;
  void run(const Bank& bank, double frame, double level, double transpose, double sr, Block& L, Block& R,
           double pan, int count) {
    static constexpr double bands[] = {90, 180, 360, 720, 1440, 2880, 5760, 11520, 18000};
    int fi = int(frame);
    double ratio = frame - fi, pl = std::cos((pan + 1) * Tau / 8), pr = std::sin((pan + 1) * Tau / 8);
    for (int j = 0; j < 9; j++) {
      int k = fi * 9 + j;
      double f = bands[j] * transpose;
      const auto& noise = bank.noise;
      double strength = (noise[k] + (double(noise[k + 9]) - noise[k]) * ratio) * level;
      double end = f >= sr * .48 ? 0 : strength * clamp((sr * .48 - f) / (sr * .06));
      double g = prev[j];
      prev[j] = end;
      if (std::abs(end) + std::abs(g) < 1e-8)
        continue;
      double t = Tau * clamp(f, 25, sr * .475) / sr, alpha = std::sin(t) / 2.65;
      double b0 = alpha / (1 + alpha), a1 = 2 * std::cos(t) / (1 + alpha), a2 = (1 - alpha) / (1 + alpha);
      double step = (end - g) / count, normal = std::sqrt(3 / b0);
      for (int s = 0; s < count; s++) {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        double x = int32_t(seed) * (1. / 2147483648) * b0, y = x + z1[j];
        z1[j] = z2[j] + a1 * y;
        z2[j] = -x - a2 * y;
        g += step;
        L[s] = float(L[s] + pl * g * y * normal);
        R[s] = float(R[s] + pr * g * y * normal);
      }
    }
  }
};
struct Cell {
  uint32_t lfoSeed = 0, gateCount = 0;
  Block L{}, R{};
  Doubles phase, adj, freq, amp, left, right, gain, weights;
  double clock = 0, cv = 0, env = 0, release = 0, start = 0, timer = 0, lastL = 0, lastR = 0, frame = 0,
         amount = 0;
  std::array<float, 5> settings{};
  CycleState cycle;
  // When the whole bank is periodic there is no inner partial loop. Only
  // materialize the old scalar state when the graph or pitch changes.
  void restoreCycles(const Step& s, double age) {
    if (!cycle.full || !s.cycles)
      return;
    const auto& bank = *s.cycles;
    auto n = bank.harmonics.size();
    for (int k = 0; k < s.copies; k++) {
      const auto& lane = s.stack[k];
      double base = cycle.root * bank.tuning * lane.ratio;
      double p = clamp(bank.pan + lane.pan, -1, 1), angle = (1 + p) * Tau / 8;
      double gl = p == 1 ? 0 : std::cos(angle), gr = std::sin(angle);
      for (size_t j = 0; j < n; j++) {
        size_t i = k * n + j;
        double a = cycle.volume * lane.gain * bank.amplitudes[j];
        freq[i] = base * bank.harmonics[j];
        amp[i] = std::abs(a) < 1e-8 ? 0 : a;
        phase[i] = wrap(age * freq[i]);
        adj[i] = bank.initial[j] + (lane.phases.empty() ? lane.angle : lane.phases[j]);
        left[i] = gl;
        right[i] = gr;
      }
    }
    cycle.full = false;
  }
  bool waveReady = false;
  std::array<double, 8> waveDC{};
  double wavePosition = 0, waveDepth = 0, waveAmount = 0;
  bool high = false;
  FilterState filter;
  TimeState line;
  NoiseBank noise;
  Cell(const Step& s, size_t bins, double sr) {
    bool osc = s.oscillator();
    if (osc || s.partialNode()) {
      size_t n = (s.kind == Kind::tone ? 1 : bins * s.rows) * s.copies;
      phase.resize(n);
      freq.resize(n);
      amp.resize(n);
      left.resize(n);
      if (osc) {
        adj.resize(n);
        right.resize(n);
      } else {
        gain.resize(n);
        weights.resize(s.rows);
      }
    }
    if (s.kind == Kind::delay || s.kind == Kind::chorus)
      line.prepare(s.kind, sr);
  }
  void reset(unsigned seed) {
    lfoSeed = gateCount = 0;
    clear(phase);
    clear(adj);
    clear(freq);
    clear(amp);
    clear(left);
    clear(right);
    clear(gain);
    clear(weights);
    if (!weights.empty())
      weights[0] = 1;
    clock = cv = env = release = start = timer = lastL = lastR = frame = amount = 0;
    high = false;
    cycle = {};
    waveReady = false;
    waveDC.fill(0);
    settings = {};
    filter = {};
    line.reset();
    noise = {};
    noise.seed = seed * 19724129u + 117u;
  }
};
struct LayerState {
  std::vector<Cell> cells;
  Doubles dataF, dataA, dataP, dataWeights;
  Floats signal, unit, fm, pm, am, rm;
  Block localFM{}, localPM{}, localAM{}, localRM{};
  Doubles routeDepth;
  double lastPeak = 0, mix = 0, level = 0, follower = 0;
  bool started = false;
  LayerState(const Layer& l, double sr) {
    auto n = l.ids.size();
    cells.reserve(l.steps.size());
    for (auto& s : l.steps)
      cells.emplace_back(s, n, sr);
    const size_t rows = l.steps[l.bus].rows;
    dataWeights.resize(rows);
    dataF.resize(n * rows);
    dataA.resize(n * rows);
    dataP.resize(n * rows);
    if (l.tapped) {
      signal.resize(n * Q);
      unit.resize(n * Q);
    }
    if (!l.sends.empty()) {
      fm.resize(n * Q);
      pm.resize(n * Q);
      am.resize(n * Q);
      rm.resize(n * Q);
      routeDepth.resize(l.sends.size());
    }
  }
  void reset(unsigned seed) {
    for (auto& c : cells)
      c.reset(seed);
    clear(dataF);
    clear(dataA);
    clear(dataP);
    std::fill(routeDepth.begin(), routeDepth.end(), std::numeric_limits<double>::quiet_NaN());
    lastPeak = mix = level = follower = 0;
    started = false;
  }
  double cv(const Layer& l, const Step& s, Port port, int rank = 0, double fallback = 0) const {
    const auto& feeds = s.in[port];
    if (feeds.empty())
      return fallback;
    double sum = 0;
    for (auto& a : feeds) {
      auto& c = cells[a.src];
      const Step& src = l.steps[a.src];
      if (!src.on)
        continue;
      sum += a.depth * ((rank && src.kind == Kind::lfo && src.lfo.step)
                            ? src.lfo.eval(c.clock + src.lfo.phase - rank * src.lfo.step, c.lfoSeed)
                            : c.cv);
    }
    return sum;
  }
  void sum(Cell& c, const Step& s, int n) const {
    clear(c.L);
    clear(c.R);
    for (auto& f : s.in[Port::audio]) {
      const auto& src = cells[f.src];
      for (int i = 0; i < n; i++) {
        c.L[i] = float(c.L[i] + src.L[i] * f.depth);
        c.R[i] = float(c.R[i] + src.R[i] * f.depth);
      }
    }
  }
  bool modBus(Block& dst, const Step& s, Port port, int n) const {
    if (s.in[port].empty())
      return false;
    bool ring = port == Port::rm;
    dst.fill(ring ? 1.f : 0.f);
    for (auto& f : s.in[port]) {
      const auto& src = cells[f.src];
      double m = clamp(f.depth);
      for (int i = 0; i < n; i++) {
        double x = (double(src.L[i]) + src.R[i]) * .5;
        dst[i] = float(ring ? dst[i] * (1 - m + x * m) : dst[i] + x * f.depth);
      }
    }
    return true;
  }
};
void mixRoute(const Route& r, const Floats& src, Floats& dst, int n, double scale, double& last) {
  const Matrix& m = r.matrix;
  double next = r.depth / (r.port == Port::pm ? Tau : 1.) * clamp(scale, -4, 4);
  if (!std::isfinite(last))
    last = next;
  double delta = (next - last) / n;
  Block shared{}, scratch{};
  if (m.shared) {
    for (size_t j = 0; j < src.size(); j += Q)
      for (int i = 0; i < n; i++)
        shared[i] += src[j + i];
    double norm = 1. / std::sqrt(std::max<size_t>(1, src.size() / Q));
    for (int i = 0; i < n; i++)
      shared[i] = float(shared[i] * norm);
  }
  for (size_t row = 0; row + 1 < m.rows.size(); row++) {
    scratch = shared;
    for (int k = m.rows[row]; k < m.rows[row + 1]; k++) {
      auto start = m.cols[k] * Q;
      double w = m.weights[k];
      for (int i = 0; i < n; i++)
        scratch[i] = float(scratch[i] + w * src[start + i]);
    }
    double d = last;
    if (r.port == Port::rm) {
      if (m.shared || m.rows[row] < m.rows[row + 1])
        for (int i = 0; i < n; i++) {
          d += delta;
          double v = clamp(d);
          dst[row * Q + i] = float(dst[row * Q + i] * (1 - v + v * scratch[i]));
        }
    } else
      for (int i = 0; i < n; i++) {
        d += delta;
        dst[row * Q + i] = float(dst[row * Q + i] + d * scratch[i]);
      }
  }
  last = next;
}
void op(Cell& c, int i, Kind kind, double v, double root, double age, int id) {
  double f = c.freq[i];
  switch (kind) {
  case Kind::gain:
    c.amp[i] *= gain(v);
    break;
  case Kind::low:
    if (f > v)
      c.amp[i] = 0;
    break;
  case Kind::high:
    if (f < v)
      c.amp[i] = 0;
    break;
  case Kind::ratio:
    c.freq[i] *= v;
    break;
  case Kind::shift:
    c.freq[i] += v;
    break;
  case Kind::prism:
    c.freq[i] *= std::exp2(v * .004 * std::pow(std::log2(std::max(1., f / root)), 1.34));
    break;
  case Kind::comb: {
    double a = .5 + .5 * std::cos(Tau * f / v);
    c.amp[i] *= .04 + .96 * a * a;
    break;
  }
  case Kind::tilt:
    c.amp[i] *= gain(clamp(v * std::log2(std::max(1., f / root)), -80, 36));
    break;
  case Kind::limit:
    c.amp[i] = std::min(c.amp[i], gain(v));
    break;
  case Kind::pluck:
    c.amp[i] *= std::exp(-.000011 * v * std::max(0., f - root) * age);
    break;
  case Kind::spread:
    c.left[i] += (id % 2 ? 1 : -1) * v / 100 * clamp((f / root - 1) * .1);
    break;
  default:
    break;
  }
}
double snapChord(double freq, double tonic, const Doubles& notes, double wet) {
  if (!wet || !(freq > 0 && tonic > 0 && std::isfinite(freq)))
    return freq;
  const double pitch = 12 * std::log2(freq / tonic);
  double move = std::numeric_limits<double>::infinity();
  for (double note : notes) {
    const double delta = note + 12 * std::ceil((pitch - note) / 12 - .5 - 1e-12) - pitch;
    if (std::abs(delta) < std::abs(move) - 1e-10 ||
        (std::abs(std::abs(delta) - std::abs(move)) <= 1e-10 && delta < move))
      move = delta;
  }
  return freq * std::exp2(move * wet / 12);
}
void chord(const Cell& src, Cell& dst, const Step& s, double wet) {
  const auto& fx = s.fx;
  const auto n = src.freq.size();
  const size_t count = fx.stackChord ? fx.ratios.size() : 1;
  const double scale = 1 / std::sqrt(1 + (count - 1) * wet * wet);
  const double unit = 1 / (1 + (count - 1) * wet);
  dst.settings = {float(wet), float(s.rows), 0, 0, 0};
  for (size_t k = 0; k < count; ++k) {
    const double level = (k ? wet : 1.) * scale;
    for (size_t j = 0; j < n; ++j) {
      const auto i = k * n + j;
      dst.freq[i] = fx.stackChord ? src.freq[j] * fx.ratios[k]
                                  : snapChord(src.freq[j], fx.tonicHz, fx.scaleNotes, wet);
      dst.amp[i] = src.amp[j] * level;
      dst.phase[i] = src.phase[j];
      dst.left[i] = src.left[j];
      dst.gain[i] = src.gain[j];
    }
    for (size_t r = 0; r < src.weights.size(); ++r)
      dst.weights[k * src.weights.size() + r] = src.weights[r] * (k ? wet : 1.) * unit;
  }
}
void phaser(const Layer& l, LayerState& st, const Step& s, Cell& c, double dt) {
  const Fx& fx = s.fx;
  auto cv = [&](Port port) { return st.cv(l, s, port); };
  double speed = fx.paused ? 0 : clamp(fx.speed + cv(Port::speed), -20, 20) * (fx.reverse ? -1 : 1);
  c.clock = wrap(c.clock + speed * dt);
  if (!s.on)
    return;
  double wet = clamp(fx.wet + cv(Port::wet)), width = clamp(fx.width + cv(Port::width), .01, 1);
  double phase = c.clock + fx.offset + cv(Port::offset),
         period = fx.period * std::exp2(clamp(cv(Port::spacing), -10, 10));
  c.settings = {float(wrap(phase)), float(width), float(wet), float(period), float(speed)};
  for (size_t i = 0; i < c.freq.size() && wet > 0; i++) {
    const auto id = l.ids[i % l.ids.size()];
    double f = c.freq[i];
    if (fx.scale == Scale::harmonic ? id > Harmonics : !(f > 0))
      continue;
    double x = (fx.scale == Scale::harmonic ? id - 1
                : fx.scale == Scale::hz     ? f
                                            : std::log2(f / 440)) /
                   period -
               phase;
    double d = std::abs(x - std::round(x));
    if (d < width * .5)
      c.amp[i] *= 1 - wet * (.5 + .5 * std::cos(Tau * d / width));
  }
}
void effect(const Layer& l, LayerState& st, const Step& s, Cell& c, double sr, int n) {
  st.sum(c, s, n);
  if (!s.on) {
    c.line.reset();
    c.filter = {};
    return;
  }
  const auto& fx = s.fx;
  auto cv = [&](Port port) { return st.cv(l, s, port); };
  double w = clamp(fx.wet + cv(Port::wet));
  switch (s.kind) {
  case Kind::svf:
  case Kind::eq: {
    double f = clamp(fx.cutoff * std::exp2(cv(Port::cutoff)), 20, std::min(20000., sr * .475));
    double q = clamp(fx.q + cv(Port::resonance), .5, 16);
    double a = s.kind == Kind::eq ? clamp(fx.boost + cv(Port::boost), -18, 18) : w;
    c.settings = {float(f), float(q), float(a), 0, 0};
    c.filter.run(c.L, c.R, n, sr, fx, f, q, a);
    break;
  }
  case Kind::chorus:
    c.line.run(c.L, c.R, n, sr, false, false, fx.rate + cv(Port::rate), fx.depth + cv(Port::depth),
               fx.spread + cv(Port::spread), w, false);
    break;
  case Kind::delay:
    c.line.run(c.L, c.R, n, sr, true, fx.pingPong, fx.time + cv(Port::timeCV),
               fx.feedback + cv(Port::feedback), fx.damping * std::exp2(cv(Port::damping)), w,
               !s.in[Port::timeCV].empty());
    break;
  case Kind::filter: {
    double a = 1 - std::exp(-Tau * clamp(s.value * std::exp2(cv(Port::amount) * 8), 10, sr * .48) / sr);
    for (int i = 0; i < n; i++) {
      c.lastL += a * (c.L[i] - c.lastL);
      c.lastR += a * (c.R[i] - c.lastR);
      c.L[i] = float(c.lastL);
      c.R[i] = float(c.lastR);
    }
    break;
  }
  case Kind::drive: {
    double k = clamp(s.value + cv(Port::amount) * 15, .1, 32);
    for (int i = 0; i < n; i++) {
      c.L[i] = float(std::tanh(c.L[i] * k));
      c.R[i] = float(std::tanh(c.R[i] * k));
    }
    break;
  }
  default: {
    double v = clamp(st.cv(l, s, Port::amp, 0, 1), -4, 4) * gain(clamp(s.trim + cv(Port::gainCV), -96, 24));
    double p = clamp(s.pan + cv(Port::pan), -1, 1);
    double dl = (v * std::sqrt(1 - std::max(0., p)) - c.lastL) / n,
           dr = (v * std::sqrt(1 + std::min(0., p)) - c.lastR) / n;
    for (int i = 0; i < n; i++) {
      c.L[i] = float(clamp(c.L[i] * (c.lastL += dl), -128, 128));
      c.R[i] = float(clamp(c.R[i] * (c.lastR += dr), -128, 128));
    }
  }
  }
}
} // anonymous namespace
struct Voice {
  std::vector<LayerState> states;
  int key = 0, channel = 0, id = -1, oscCount = 0;
  uint32_t serial = 0, noteSeed = 0;
  double vel = 0, age = 0, off = -1, pos = 0, random = 0;
  bool active = false, latched = false, ended = false, notify = false;
  Voice(const Plan& p, double rate) {
    states.reserve(p.layers.size());
    for (const auto& l : p.layers)
      states.emplace_back(l, rate);
  }
  void trigger(uint32_t seq, int ch, int k, int noteID, double velocity, double start) {
    serial = seq;
    key = k;
    channel = ch;
    id = noteID;
    vel = clamp(velocity);
    age = 0;
    off = -1;
    pos = start;
    active = true;
    latched = ended = false;
    random = 2 * wrap(std::sin(seq * 61.15) * 8173) - 1;
    oscCount = 0;
    for (size_t i = 0; i < states.size(); i++)
      states[i].reset(seq * 37 + uint32_t(i));
  }
  void release() {
    if (off >= 0 || !active)
      return;
    off = 0;
    latched = false;
    for (auto& st : states)
      for (auto& c : st.cells)
        c.release = c.env;
  }
  double mod(const Layer& l, const Engine& e, int rank, Target target,
             const std::string_view object = {}) const {
    double sum = 0;
    for (const auto& r : l.mods) {
      if (r.target != target || (target == Target::module && r.module != object) ||
          (target == Target::index && !r.path.empty() && r.path != object))
        continue;
      const auto& st = states[r.src];
      const auto& plan = e.plan;
      double value = 0, phase = rank * r.step;
      switch (r.controls) {
      case Control::random:
        value = random;
        break;
      case Control::env:
        if (r.control >= 0)
          value = st.cells[r.control].cv;
        break;
      case Control::velocity:
        value = vel;
        break;
      case Control::key:
        value = clamp((key - 60) / 48., -1, 1);
        break;
      case Control::macro:
        value = e.params[Macro];
        break;
      case Control::follower:
        value = st.follower;
        break;
      case Control::master:
        value = plan.master.eval(e.clock * plan.master.rate + plan.master.phase - phase, e.lfoSession);
        break;
      case Control::lfo:
        if (r.control >= 0) {
          auto& o = plan.layers[r.src].steps[r.control].lfo;
          value = o.eval(st.cells[r.control].clock + o.phase - phase, st.cells[r.control].lfoSeed);
        }
        break;
      }
      sum += r.depth * value;
    }
    return sum;
  }
  void controls(const Engine& e, double dt) {
    for (size_t i = 0; i < states.size(); i++) {
      auto& st = states[i];
      const auto& l = e.plan.layers[i];
      for (int j = 0; j < l.control; j++) {
        const auto& s = l.steps[j];
        if (s.kind != Kind::env || !s.in[Port::trigger].empty())
          continue;
        auto& c = st.cells[j];
        c.env = off < 0 ? s.env.eval(age + dt) : s.env.release(off + dt, c.release);
        c.cv = s.on ? c.env : 0;
      }
    }
    for (size_t i = 0; i < states.size(); i++) {
      auto& st = states[i];
      const auto& l = e.plan.layers[i];
      for (int j = 0; j < l.control; j++) {
        const auto& s = l.steps[j];
        auto& c = st.cells[j];
        auto cv = [&](Port p) { return st.cv(l, s, p); };
        if (!s.on) {
          c.cv = 0;
          continue;
        }
        switch (s.kind) {
        case Kind::env: {
          if (s.in[Port::trigger].empty())
            break;
          bool high = off < 0 && cv(Port::trigger) > .5;
          if (high != c.high) {
            c.high = high;
            c.timer = 0;
            c.start = c.env;
          }
          c.timer += dt;
          if (high) {
            double a = std::max(.003, s.env.a);
            c.env = c.timer < a ? c.start + (1 - c.start) * c.timer / a : s.env.eval(c.timer);
          } else
            c.env = s.env.release(c.timer, c.start);
          c.cv = c.env;
          break;
        }
        case Kind::lfo: {
          auto& o = s.lfo;
          if (!st.started && !o.retrigger)
            c.clock = e.clock * o.rate;
          bool high = cv(Port::trigger) > .5;
          if (high && !c.high) {
            c.clock = 0;
            ++c.gateCount;
          }
          c.high = high;
          double delta = (j == l.primaryLfo ? mod(l, e, 0, Target::rate) : 0) + cv(Port::rate);
          c.clock += dt * clamp(o.rate + delta, 0, 50);
          if (o.shape == Shape::random) {
            const auto seed = o.retrigger || o.once || c.gateCount ? noteSeed : e.lfoSession;
            c.lfoSeed = mix32((seed ^ o.stream) + c.gateCount * 0x85ebca6bu);
          }
          c.cv = o.eval(c.clock + o.phase, c.lfoSeed);
          break;
        }
        case Kind::velocity:
          c.cv = vel;
          break;
        case Kind::key:
          c.cv = clamp((key - 60) / 48., -1, 1);
          break;
        case Kind::random:
          c.cv = random;
          break;
        case Kind::macro:
          c.cv = e.params[Macro];
          break;
        case Kind::gate:
          c.cv = off < 0;
          break;
        case Kind::constant:
          c.cv = s.value;
          break;
        case Kind::math:
          c.cv = clamp(cv(Port::inA) * st.cv(l, s, Port::inB, 0, 1) + cv(Port::add) + s.value, -16, 16);
          break;
        default:
          break;
        }
      }
    }
  }
  void source(const Engine& e, const Layer& l, LayerState& st, const Step& s, Cell& c, double root,
              double master, double at) {
    const auto& b = *e.plan.bank;
    auto* upstream = l.source >= 0 ? &states[l.source] : nullptr;
    double base = l.follow ? e.params[Morph] + master : l.morph;
    double pos = at + l.posOffset + mod(l, e, 0, Target::position) + st.cv(l, s, Port::position);
    double frame = c.frame = clamp(b.origin + clamp(pos) * b.step, 0, b.frames - 1.0001);
    int fi = int(frame);
    double frac = frame - fi;
    c.amount = s.on ? clamp(base + st.cv(l, s, Port::morph) + mod(l, e, 0, Target::morph)) : 0;
    if (upstream)
      c.weights = upstream->dataWeights;
    for (size_t j = 0; j < c.freq.size(); j++) {
      const auto id = j < l.ids.size() ? j : j % l.ids.size();
      auto slot = l.slots[id];
      auto& a = e.plan.partials[slot];
      int rank = l.ranks[id];
      auto cv = [&](Port p) { return st.cv(l, s, p, rank); };
      double t = clamp(base + cv(Port::morph) + mod(l, e, rank, Target::morph));
      double f = a.ratio * root, amp = a.amp, ph = a.phase;
      if (upstream) {
        auto k = l.inherited[id] + (j / l.ids.size()) * e.plan.layers[l.source].ids.size();
        f = upstream->dataF[k];
        amp = upstream->dataA[k];
        ph = upstream->dataP[k];
      } else if (t > 0) {
        int u = fi * b.stride + slot + 1, v = u + b.stride;
        double x = b.freq[u], y = b.freq[v], h = x && y ? x + (y - x) * frac : (x ? x : y);
        double bamp = ended ? 0 : b.amp[u] + (double(b.amp[v]) - b.amp[u]) * frac;
        if (h > 0)
          f = a.amp > 0 && t < 1 ? f * std::pow(h * root / f, t) : h * root;
        amp = std::sqrt((1 - t) * amp * amp + t * bamp * bamp);
      }
      double pitch = l.tune + s.value + (mod(l, e, rank, Target::pitch) + cv(Port::pitch)) / 100;
      if (pitch)
        f *= std::exp2(pitch / 12);
      c.freq[j] = s.on ? f : 0;
      c.amp[j] = s.on ? amp : 0;
      c.phase[j] = ph;
      c.left[j] = l.pan + cv(Port::pan) + mod(l, e, rank, Target::pan);
      c.gain[j] = cv(Port::gainCV) + mod(l, e, rank, Target::gain);
    }
  }
  void oscillator(const Layer& l, LayerState& st, const Step& s, Cell& c, const Cell* partial, int n,
                  double sr, double root, bool tapped, bool drain, unsigned buses) {
    clear(c.L);
    clear(c.R);
    bool tone = s.kind == Kind::tone;
    if (!s.on || (!partial && !tone)) {
      clear(c.amp);
      c.cycle.root = -1;
      return;
    }
    bool fm = st.modBus(st.localFM, s, Port::fm, n), pm = st.modBus(st.localPM, s, Port::pm, n);
    bool am = st.modBus(st.localAM, s, Port::am, n), rm = st.modBus(st.localRM, s, Port::rm, n);
    int copies = s.copies, baseBins = tone ? 1 : int(l.ids.size()), bins = baseBins * s.rows;
    bool plain = !tapped && !fm && !pm && !am && !rm && (tone || !buses);
    double dt = n / sr, ka = 1 - std::exp(-dt / .00125), kf = 1 - std::exp(-dt / .001);
    const WaveBank* table = s.wave.get();
    const double dcRate = table && table->live != Warp::off ? 1 - std::exp(-Tau * 8 / sr) : 0;
    const double pos = table ? clamp(table->position + st.cv(l, s, Port::frameCV)) : 0;
    const double depth = table ? clamp(table->depth + st.cv(l, s, Port::spectrumCV)) : 0;
    const double amount = table ? clamp(table->amount + st.cv(l, s, Port::warpCV)) : 0;
    if (!c.waveReady) {
      c.wavePosition = pos;
      c.waveDepth = depth;
      c.waveAmount = amount;
    }
    c.settings = {float(pos), float(depth), float(amount), 0, tone ? 1.f : 0.f};
    if (s.cycles && plain && partial && !partial->amount && (age == 0 || c.cycle.root == root)) {
      const double volume =
          drain ? 0 : clamp(st.cv(l, s, Port::amp, 0, s.sustain ? 1 : double(off < 0)), 0, 4);
      c.settings[3] = float(c.cycle.render(s, root, age, l.pan + s.pan, volume * vel, ka, sr, n, c.L, c.R));
      if (c.cycle.full) {
        if (c.cycle.volume >= 1e-8)
          oscCount += s.cycles->active;
        return;
      }
    } else if (!tone) {
      c.restoreCycles(s, age);
      c.cycle.root = -1;
      c.cycle.covered.fill(0);
    }
    for (int j = 0; j < bins; j++) {
      const int id = j < baseBins ? j : j % baseBins;
      const double weight = partial && s.rows > 1 ? partial->weights[j / baseBins] : 1;
      int rank = tone ? 0 : l.ranks[id];
      auto cv = [&](Port p) { return st.cv(l, s, p, rank); };
      double f = partial ? partial->freq[j] : root * std::exp2(l.tune / 12);
      double a = partial ? partial->amp[j] : 1, initial = partial ? partial->phase[j] : 0;
      double pitch = s.value + cv(Port::pitch) / 100;
      if (pitch)
        f *= std::exp2(pitch / 12);
      if (!std::isfinite(f) || f <= 0) {
        f = 0;
        a = 0;
      }
      f = std::min(f, sr * 32);
      double db = (partial ? partial->gain[j] : 0) + s.trim + cv(Port::gainCV);
      a = clamp(a * (db ? gain(clamp(db, -96, 42)) : 1), 0, 6);
      double pan = (partial ? partial->left[j] : l.pan) + s.pan + cv(Port::pan);
      double vol = drain ? 0 : clamp(st.cv(l, s, Port::amp, rank, s.sustain ? 1 : double(off < 0)), 0, 4);
      int base = id * Q;
      for (int k = 0; k < copies; k++) {
        int ix = j + k * bins;
        const auto& lane = s.stack[k];
        double ratio = lane.ratios.empty() ? lane.ratio : lane.ratios[id];
        double freq = f ? std::max(0., f * ratio + lane.offset) : 0;
        double safe = guard(freq, sr), amp = a * (safe * vol * vel) * lane.gain;
        double phase = initial + (lane.phases.empty() ? lane.angle : lane.phases[id]);
        double gl = lane.left, gr = lane.right;
        if (pan != 0) {
          double p = clamp(pan + lane.pan, -1, 1), pa = (1 + p) * Tau / 8;
          gl = p == 1 ? 0 : std::cos(pa);
          gr = std::sin(pa);
        }
        if (!c.freq[ix] && !c.amp[ix]) {
          c.freq[ix] = freq;
          c.left[ix] = gl;
          c.right[ix] = gr;
          c.adj[ix] = phase;
        }
        double lastF = c.freq[ix], lastA = c.amp[ix], endA = lastA + (amp - lastA) * ka;
        if (std::abs(endA) < 1e-8)
          endA = 0;
        double endF = !lastF || !lastA ? freq : lastF + (freq - lastF) * kf;
        double adj = c.adj[ix], ph = c.phase[ix], shift = phase - adj - std::floor(phase - adj + .5);
        c.adj[ix] = adj + shift;
        c.freq[ix] = endF;
        c.amp[ix] = endA;
        if (!tapped && !lastA && !endA) {
          c.phase[ix] = wrap(ph + (lastF + endF) * .5 * dt);
          continue;
        }
        if (endA > 0 || tapped)
          oscCount++;
        if (s.cycles && s.cycles->harmonics[j] <= c.cycle.covered[k]) {
          c.phase[ix] = wrap(ph + lastF / sr * n);
          c.left[ix] = gl;
          c.right[ix] = gr;
          continue;
        }
        double inc = lastF / sr, v = lastA, pl = c.left[ix], pr = c.right[ix];
        double df = (endF - lastF) / (sr * n), da = (endA - lastA) / n, dp = shift / n, dl = (gl - pl) / n,
               dr = (gr - pr) / n;
        if (table) {
          const double startBand = waveBand(lastF, sr, table->live, c.waveAmount);
          const double endBand = waveBand(endF, sr, table->live, amount);
          for (int i = 0; i < n; i++) {
            const double t = double(i) / n;
            double w =
                readWave(*table, ph + adj + (pm ? st.localPM[i] : 0), startBand + (endBand - startBand) * t,
                         c.wavePosition + (pos - c.wavePosition) * t, c.waveDepth + (depth - c.waveDepth) * t,
                         c.waveAmount + (amount - c.waveAmount) * t);
            if (dcRate) {
              c.waveDC[k] += (w - c.waveDC[k]) * dcRate;
              w -= c.waveDC[k];
            }
            const double val = v * w * (1. + (am ? st.localAM[i] : 0)) * (rm ? st.localRM[i] : 1);
            c.L[i] = float(c.L[i] + val * pl);
            c.R[i] = float(c.R[i] + val * pr);
            ph = wrap(ph + inc + (fm ? st.localFM[i] / sr : 0));
            inc += df;
            v += da;
            pl += dl;
            pr += dr;
            adj += dp;
          }
        } else if (plain && std::abs(df) < 1e-16) {
          double step = (inc + dp) * Tau, theta = (ph + adj) * Tau, mul = 2 * std::cos(step);
          double x = std::sin(theta - step), y = std::sin(theta);
          if (dl == 0 && dr == 0 && n >= 16 && !(n & 3))
            addSteady(c.L, c.R, n, x, y, mul, v, da, pl, pr);
          else
            for (int i = 0; i < n; i++) {
              double val = v * y, z = mul * y - x;
              c.L[i] = float(c.L[i] + val * pl);
              c.R[i] = float(c.R[i] + val * pr);
              x = y;
              y = z;
              v += da;
              pl += dl;
              pr += dr;
            }
          ph = wrap(ph + inc * n + df * n * (n - 1) * .5);
        } else {
          for (int i = 0; i < n; i++) {
            int h = base + i;
            double w = sine(ph + adj + (!tone && (buses & 2) ? st.pm[h] : 0) + (pm ? st.localPM[i] : 0)) *
                       (1. + (!tone && (buses & 4) ? st.am[h] : 0) + (am ? st.localAM[i] : 0)) *
                       (!tone && (buses & 8) ? st.rm[h] : 1) * (rm ? st.localRM[i] : 1);
            double val = v * w;
            if (tapped) {
              st.unit[h] = float(st.unit[h] + w * safe * weight / copies);
              st.signal[h] = float(st.signal[h] + val);
            }
            c.L[i] = float(c.L[i] + val * pl);
            c.R[i] = float(c.R[i] + val * pr);
            ph += inc + (!tone && (buses & 1) ? st.fm[h] / sr : 0) + (fm ? st.localFM[i] / sr : 0);
            if (!plain)
              ph = wrap(ph);
            inc += df;
            v += da;
            pl += dl;
            pr += dr;
            adj += dp;
          }
          ph = wrap(ph);
        }
        c.phase[ix] = ph;
        c.left[ix] = pl;
        c.right[ix] = pr;
      }
    }
    if (table) {
      c.wavePosition = pos;
      c.waveDepth = depth;
      c.waveAmount = amount;
      c.waveReady = true;
    }
  }
  void render(Engine& e, double sr, int n, Block& L, Block& R) {
    const Plan& p = e.plan;
    const auto& b = *p.bank;
    double dt = n / sr, root = hz(key + e.bends[channel]), before = pos;
    oscCount = 0;
    if (!p.frozen && e.params[Speed]) {
      double x = pos + dt * e.params[Speed] / b.duration;
      if (x > 1 || x < 0) {
        if (p.loop)
          x = wrap(x);
        else {
          x = clamp(x);
          ended = true;
        }
      } else
        ended = false;
      pos = x;
    }
    bool sounding = off < 0 || off <= p.release + .012;
    bool drain = p.hasTail && off >= std::max(.007, p.release);
    controls(e, dt);
    double master =
        p.master.active ? p.master.eval(e.clock * p.master.rate + p.master.phase, e.lfoSession) * p.master.depth : 0;
    for (size_t i = 0; i < p.layers.size(); i++) {
      const auto& l = p.layers[i];
      auto& st = states[i];
      auto& out = st.cells[l.bus];
      clear(out.L);
      clear(out.R);
      clear(st.signal);
      clear(st.unit);
      if (!l.active) {
        clear(st.dataF);
        clear(st.dataA);
        st.mix = st.lastPeak = st.follower = 0;
        continue;
      }
      unsigned buses = 0;
      for (size_t j = 0; j < l.sends.size(); j++) {
        const auto& send = l.sends[j];
        const auto& src = states[send.src];
        if (!p.layers[send.src].active)
          continue;
        unsigned flag = 1u << (send.port - Port::fm);
        auto& dst = flag == 1 ? st.fm : flag == 2 ? st.pm : flag == 4 ? st.am : st.rm;
        if (!(buses & flag))
          std::fill(dst.begin(), dst.end(), flag == 8 ? 1.f : 0.f);
        buses |= flag;
        double k = 1 + mod(l, e, 0, Target::index, send.id) + st.cv(l, l.steps[l.bus], Port::index);
        mixRoute(send, send.unit ? src.unit : src.signal, dst, n, k, st.routeDepth[j]);
      }
      for (int j = l.control; j < int(l.steps.size()); j++) {
        const auto& s = l.steps[j];
        auto& c = st.cells[j];
        const auto* partial = s.in[Port::partial].empty() ? nullptr : &st.cells[s.in[Port::partial][0].src];
        if (s.kind == Kind::source)
          source(e, l, st, s, c, root, master, before);
        else if (s.partialNode()) {
          if (!partial) {
            clear(c.freq);
            clear(c.amp);
            c.amount = 0;
            continue;
          }
          c.frame = partial->frame;
          c.amount = partial->amount;
          if (s.kind == Kind::chord && s.on) {
            chord(*partial, c, s, clamp(s.fx.wet + st.cv(l, s, Port::wet)));
            continue;
          }
          c.weights = partial->weights;
          c.freq = partial->freq;
          c.amp = partial->amp;
          c.phase = partial->phase;
          c.left = partial->left;
          c.gain = partial->gain;
          if (s.kind == Kind::phaser) {
            phaser(l, st, s, c, dt);
            continue;
          }
          if (!s.on)
            continue;
          for (size_t h = 0; h < c.freq.size(); h++) {
            const auto bin = h < l.ids.size() ? h : h % l.ids.size();
            int rank = l.ranks[bin];
            double v = mod(l, e, rank, Target::module, s.id) + st.cv(l, s, Port::amount, rank);
            op(c, int(h), s.kind, v ? clamp(s.value + v * (s.hi - s.lo), s.lo, s.hi) : s.value, root, age,
               l.ids[bin]);
          }
        } else if (s.kind == Kind::out) {
          st.sum(c, s, n);
          if (partial) {
            st.dataWeights = partial->weights;
            for (size_t h = 0; h < partial->freq.size(); h++) {
              double f = partial->freq[h], db = partial->gain[h];
              bool valid = std::isfinite(f) && f > 0;
              st.dataF[h] = valid ? std::min(f, sr * 32) : 0;
              st.dataA[h] = valid ? clamp(partial->amp[h] * (db ? gain(clamp(db, -96, 42)) : 1), 0, 6) : 0;
              st.dataP[h] = partial->phase[h];
            }
          } else {
            clear(st.dataF);
            clear(st.dataA);
            clear(st.dataP);
          }
        } else if (s.kind == Kind::receive) {
          clear(c.L);
          clear(c.R);
          if (s.on)
            for (const auto& r : l.audio) {
              auto& src = states[r.src].cells[p.layers[r.src].bus];
              double k = gain(r.depth) * gain(l.receiveDb + s.trim);
              for (int h = 0; h < n; h++) {
                c.L[h] = float(c.L[h] + src.L[h] * k);
                c.R[h] = float(c.R[h] + src.R[h] * k);
              }
            }
        } else if (s.kind == Kind::residue) {
          clear(c.L);
          clear(c.R);
          if (s.on && l.source < 0 && partial) {
            double volume = drain ? 0 : st.cv(l, s, Port::amp, 0, s.sustain ? 1 : double(off < 0));
            double value = ended || l.ids.empty()
                               ? 0
                               : l.noise * e.params[Noise] * std::sqrt(partial->amount) * volume * vel *
                                     gain(clamp(s.trim + st.cv(l, s, Port::gainCV), -96, 24));
            c.noise.run(b, partial->frame, value, root / hz(p.ref) * std::exp2(l.tune / 12), sr, c.L, c.R,
                        l.pan, n);
          }
        } else if (s.oscillator())
          oscillator(l, st, s, c, partial, n, sr, root, j == l.tap && l.tapped, drain, buses);
        else {
          effect(l, st, s, c, sr, n);
          if (s.tail && (c.filter.ringing || c.line.remaining > 0))
            sounding = true;
        }
      }
      double dry = st.mix, volume = st.level,
             inc = (double(l.output && !l.mute && (!p.solo || l.solo)) - dry) / n;
      double dv = (l.gain - volume) / n;
      float peak = 0;
      for (int h = 0; h < n; h++) {
        dry += inc;
        volume += dv;
        out.L[h] = float(out.L[h] * volume);
        out.R[h] = float(out.R[h] * volume);
        peak = std::max({peak, std::abs(out.L[h]), std::abs(out.R[h])});
        L[h] = float(L[h] + out.L[h] * dry);
        R[h] = float(R[h] + out.R[h] * dry);
      }
      st.mix = dry;
      st.level = l.gain;
      st.lastPeak = peak;
      st.follower = st.follower * .75 + clamp(peak) * .25;
      st.started = true;
    }
    age += dt;
    if (off >= 0)
      off += dt;
    if (!sounding)
      active = false;
  }
  void adopt(const Voice& old, const Engine& from, const Engine& to) {
    trigger(old.serial, old.channel, old.key, old.id, old.vel, old.pos);
    age = old.age;
    off = old.off;
    latched = old.latched;
    random = old.random;
    noteSeed = old.noteSeed;
    ended = old.ended;
    notify = old.notify;
    if (from.plan.bank != to.plan.bank || from.params[Position] != to.params[Position]) {
      pos = to.params[Position];
      ended = false;
    }
    for (size_t i = 0; i < states.size(); i++) {
      auto& st = states[i];
      auto& l = to.plan.layers[i];
      auto ol = std::find_if(from.plan.layers.begin(), from.plan.layers.end(),
                             [&](const Layer& x) { return x.id == l.id; });
      if (ol == from.plan.layers.end())
        continue;
      auto& src = old.states[ol - from.plan.layers.begin()];
      st.follower = src.follower;
      st.level = src.level;
      st.mix = src.mix;
      st.started = src.started;
      for (size_t j = 0; j < l.steps.size(); j++) {
        const auto& s = l.steps[j];
        auto& c = st.cells[j];
        auto at = std::find_if(ol->steps.begin(), ol->steps.end(),
                               [&](const Step& x) { return x.kind == s.kind && x.id == s.id; });
        if (at == ol->steps.end())
          continue;
        const auto& v = src.cells[at - ol->steps.begin()];
        c.clock = v.clock;
        c.lfoSeed = v.lfoSeed;
        c.gateCount = v.gateCount;
        c.cv = v.cv;
        c.env = v.env;
        c.release = v.release;
        c.start = v.start;
        c.timer = v.timer;
        c.high = v.high;
        c.lastL = v.lastL;
        c.lastR = v.lastR;
        c.filter = v.filter;
        c.noise = v.noise;
        if(s.wave&&s.wave->live!=Warp::off)c.waveDC=v.waveDC;
        if (s.kind == Kind::delay || s.kind == Kind::chorus)
          c.line.adopt(v.line, from.sampleRate * from.plan.quality, to.sampleRate * to.plan.quality);
        if (!s.oscillator())
          continue;
        bool tone = s.kind == Kind::tone;
        int bins = tone ? 1 : int(l.ids.size()), prev = tone ? 1 : int(ol->ids.size());
        for (int k = 0; k < bins; k++) {
          int b = tone ? 0 : int(std::find(ol->ids.begin(), ol->ids.end(), l.ids[k]) - ol->ids.begin());
          if (b >= prev)
            continue;
          for (int row = 0; row < std::min(s.rows, at->rows); row++)
            for (int a = 0; a < std::min(s.copies, at->copies); a++) {
              int u = k + (row + a * s.rows) * bins, h = b + (row + a * at->rows) * prev;
              c.phase[u] = v.phase[h];
              c.adj[u] = v.adj[h];
              c.amp[u] = v.amp[h];
              c.freq[u] = v.freq[h];
              c.left[u] = v.left[h];
              c.right[u] = v.right[h];
            }
        }
      }
    }
  }
};

Engine::Engine(Plan p, double sr) : plan(std::move(p)), sampleRate(sr), params(plan.params) {
  // Engine construction is on the control thread, never in a sample loop.
  lfoSession = std::random_device{}();
  int q = plan.quality;
  if (q > 1) {
    int len = 32 * q + 1, h = len / 2;
    double c = .445 / q, total = 0;
    for (int i = 0; i < len; i++) {
      int d = i - h;
      double a = Tau * i / (len - 1);
      fir[i] = (d == 0 ? 2 * c : std::sin(Tau * d * c) / (Tau * .5 * d)) *
               (.42 - .5 * std::cos(a) + .08 * std::cos(a * 2));
      total += fir[i];
    }
    for (int i = 0; i < len; i++)
      fir[i] /= total;
  }
  // This bounds warm storage, never admission. A new note grows the pool if needed.
  size_t requested = plan.voices ? size_t(plan.voices) : 128;
  size_t count = std::max<size_t>(
      1, std::min({requested, size_t(128), size_t(32u << 20) / std::max<size_t>(1, plan.storage(sr))}));
  pool.reserve(count);
  for (size_t i = 0; i < count; i++)
    pool.push_back(std::make_unique<Voice>(plan, sr * q));
}
Engine::~Engine() = default;
Voice& Engine::acquire() {
  for (auto& v : pool)
    if (!v->active)
      return *v;
  pool.push_back(std::make_unique<Voice>(plan, sampleRate * plan.quality));
  return *pool.back();
}
size_t Engine::count() const {
  size_t n = 0;
  for (const auto& v : pool)
    n += v->active;
  return n;
}
void Engine::adopt(Engine& prev) {
  lfoSession = prev.lfoSession;
  lfoSerial = prev.lfoSerial;
  serial = prev.serial;
  clock = prev.clock;
  volume = prev.volume;
  pedal = prev.pedal;
  bends = prev.bends;
  if (plan.quality == prev.plan.quality) {
    historyL = prev.historyL;
    historyR = prev.historyR;
    write = prev.write;
  }
  for (const auto& v : prev.pool)
    if (v->active) {
      for (size_t i = 0; i < v->states.size(); ++i) {
        auto& cells = v->states[i].cells;
        for (size_t j = 0; j < cells.size(); ++j)
          if (cells[j].cycle.full)
            cells[j].restoreCycles(prev.plan.layers[i].steps[j], v->age);
      }
      acquire().adopt(*v, prev, *this);
    }
}
void Engine::reset() {
  for (auto& v : pool) {
    if (v->active && v->notify)
      ends.send(v->channel, v->key, v->id);
    v->active = false;
  }
  serial = 0;
  clock = volume = peakL = peakR = 0;
  hot = false;
  write = 0;
  clear(historyL);
  clear(historyR);
  clear(bends);
  clear(pedal);
}
bool Engine::noteOn(int channel, int key, int id, double velocity, bool notify) {
  if (channel < 0 || channel >= 16 || key < 0 || key >= 128 || !std::isfinite(velocity))
    return false;
  if (plan.voices && count() >= plan.voices) {
    if (notify)
      ends.send(channel, key, id);
    return false;
  }
  auto& v = acquire();
  v.trigger(++serial, channel, key, id, velocity, params[Position]);
  v.noteSeed = mix32(lfoSession + mix32(uint32_t(id)) + (++lfoSerial) * 0x9e3779b9u);
  v.notify = notify;
  return true;
}
void Engine::noteOff(int channel, int key, int id, bool choke, bool midiFIFO) {
  Voice* earliest = nullptr;
  for (auto& v : pool) {
    if (!v->active || (channel >= 0 && v->channel != channel) || (key >= 0 && v->key != key) ||
        (id != -1 && v->id != id))
      continue;
    if (channel == -2 && v->id >= -1)
      continue;
    if (id == -1 && channel >= 0 && v->id < -1)
      continue;
    if (choke) {
      if (v->notify)
        ends.send(v->channel, v->key, v->id);
      v->active = false;
      continue;
    }
    if (v->off >= 0 || v->latched)
      continue;
    if (midiFIFO && id == -1 && key >= 0 && channel >= 0) {
      if (!earliest || v->serial < earliest->serial)
        earliest = v.get();
    } else if (pedal[v->channel])
      v->latched = true;
    else
      v->release();
  }
  if (earliest) {
    if (pedal[channel])
      earliest->latched = true;
    else
      earliest->release();
  }
}
void Engine::sustain(int channel, bool down) {
  if (channel < 0 || channel >= 16)
    return;
  pedal[channel] = down;
  if (!down)
    for (auto& v : pool)
      if (v->active && v->channel == channel && v->latched)
        v->release();
}
void Engine::parameter(int k, double value) {
  if (k < 0 || k >= ParamCount || !std::isfinite(value))
    return;
  params[k] = clamp(value, lows[k], highs[k]);
  if (k == Position)
    for (auto& v : pool)
      if (v->active) {
        v->pos = params[k];
        v->ended = false;
      }
}
void Engine::process(float* left, float* right, int frames, bool preMaster) {
  int q = plan.quality;
  double sr = sampleRate * q;
  for (int base = 0; base < frames;) {
    int n = std::min(Q / q, frames - base), samples = n * q;
    clear(scratchL);
    clear(scratchR);
    for (auto& v : pool)
      if (v->active) {
        v->render(*this, sr, samples, scratchL, scratchR);
        if (!v->active && v->notify)
          ends.send(v->channel, v->key, v->id, base + n - 1);
      }
    double goal = gain(params[Level]) * .68;
    double delta = (goal - volume) / samples;
    for (int i = 0; i < samples; i++) {
      volume += delta;
      scratchL[i] = float(scratchL[i] * volume);
      scratchR[i] = float(scratchR[i] * volume);
    }
    volume = goal; // land exactly on digital silence after the short gain ramp
    for (int k = 0; k < n; k++) {
      float a = scratchL[k], b = scratchR[k];
      if (q > 1) {
        int len = 32 * q + 1;
        for (int j = 0; j < q; j++) {
          historyL[write] = scratchL[k * q + j];
          historyR[write] = scratchR[k * q + j];
          if (++write == len)
            write = 0;
        }
        double x = 0, y = 0;
        int h = write;
        for (int i = 0; i < len; i++) {
          x += historyL[h] * fir[i];
          y += historyR[h] * fir[i];
          if (++h == len)
            h = 0;
        }
        a = float(x);
        b = float(y);
      }
      hot |= std::abs(a) > .86 || std::abs(b) > .86;
      left[base + k] = preMaster ? a : limit(a);
      right[base + k] = preMaster ? b : limit(b);
      peakL = std::max(peakL, std::abs(double(left[base + k])));
      peakR = std::max(peakR, std::abs(double(right[base + k])));
    }
    base += n;
    clock += samples / sr;
  }
}
void Engine::observe(Meter& m, int group, int unit) const {
  m.notes = m.held = m.oscillators = 0;
  m.note = -1;
  m.position = params[Position];
  m.levelL = peakL;
  m.levelR = peakR;
  m.hot = hot;
  m.amount = clamp(params[Morph] +
                   (plan.master.active
                        ? plan.master.depth * plan.master.eval(clock * plan.master.rate + plan.master.phase, lfoSession)
                        : 0));
  clear(m.levels);
  clear(m.probe);
  clear(m.visual);
  clear(m.settings);
  clear(m.keysDown);
  m.randomSteps = {};
  m.randomMaster = {};
  m.group = group;
  m.unit = unit;
  const Voice* newest = nullptr;
  for (auto& v : pool)
    if (v->active) {
      ++m.notes;
      m.held += v->off < 0;
      m.oscillators += v->oscCount;
      if (v->off < 0 && v->id >= -1)
        m.keysDown[v->key] = true;
      if (!newest || v->serial > newest->serial)
        newest = v.get();
      for (size_t i = 0; i < v->states.size(); i++)
        m.levels[i] = std::max(m.levels[i], float(v->states[i].lastPeak));
    }
  if (!newest)
    return;
  m.note = newest->key;
  if (plan.master.active && plan.master.shape == Shape::random)
    m.randomMaster = {lfoSession, 0, plan.master.tracePosition(clock * plan.master.rate)};
  m.position = newest->pos;
  size_t dest = 0;
  for (size_t i = 0; i < plan.layers.size(); i++) {
    const Layer& l = plan.layers[i];
    const LayerState& st = newest->states[i];
    const int at = int(i) == group && unit >= 0 && unit < l.control && l.steps[unit].kind == Kind::lfo
                      ? unit : l.primaryLfo;
    if (at >= 0 && l.steps[at].on && l.steps[at].lfo.shape == Shape::random) {
      const auto& c = st.cells[at];
      const auto& o = l.steps[at].lfo;
      m.randomSteps[i] = {c.lfoSeed, at, o.tracePosition(c.clock)};
    }
    for (size_t k = 0; k < l.ids.size() && dest + 2 < m.visual.size(); k++, dest += 3) {
      if (l.tap < 0 || !l.active)
        continue;
      const auto& c = st.cells[l.tap];
      if (c.cycle.full) {
        const auto& s = l.steps[l.tap];
        const auto& bank = *s.cycles;
        double f = c.cycle.root * bank.tuning * s.stack[0].ratio * bank.harmonics[k];
        m.visual[dest] = float(f);
        m.visual[dest + 1] = float(c.cycle.volume * s.stack[0].gain * bank.amplitudes[k]);
        m.visual[dest + 2] = float(wrap(newest->age * f));
        continue;
      }
      m.visual[dest] = float(c.freq[k]);
      m.visual[dest + 1] = float(c.amp[k]);
      m.visual[dest + 2] = float(c.phase[k]);
    }
    if (int(i) != group || unit < 0 || unit >= int(l.steps.size()))
      continue;
    const auto& c = st.cells[unit];
    auto& s = l.steps[unit];
    if (s.on)
      m.settings = c.settings;
    if (unit < l.control)
      m.probe[0] = float(c.cv);
    else if (s.partialNode()) {
      for (size_t k = 0; k < std::min<size_t>(256, c.amp.size()); k++)
        m.probe[k] = float(c.amp[k]);
    } else {
      std::copy(c.L.begin(), c.L.end(), m.probe.begin());
      std::copy(c.R.begin(), c.R.end(), m.probe.begin() + Q);
    }
  }
}
} // namespace partia
