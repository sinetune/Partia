#include "graph.hpp"
#include <miniz.h>
#include <stdexcept>
#include <string_view>

namespace partia {
void check(bool ok, const char* desc) {
  if (!ok)
    throw std::runtime_error(desc);
}
Bytes packState(const Json& data) {
  auto text = data.dump();
  check(text.size() < maxStateBytes, "Partia state too large");
  uint32_t len = uint32_t(text.size());
  mz_ulong n = mz_compressBound(len);
  Bytes bytes(8 + n);
  memcpy(bytes.data(), "PAN1", 4);
  memcpy(bytes.data() + 4, &len, 4);
  check(mz_compress2(bytes.data() + 8, &n, (const uint8_t*)text.data(), len, 2) == MZ_OK,
        "Partia state compression");
  bytes.resize(8 + n);
  return bytes;
}

Json unpackState(std::span<const uint8_t> data) {
  check(data.size() >= 12 && data.size() <= maxStateBytes && memcmp(data.data(), "PAN1", 4) == 0,
        "Unknown state header");
  uint32_t len = 0;
  memcpy(&len, data.data() + 4, 4);
  check(len > 0 && len < maxStateBytes, "Invalid state size");
  std::string text(len, '\0');
  mz_ulong n = len;
  check(mz_uncompress((uint8_t*)text.data(), &n, data.data() + 8, mz_ulong(data.size() - 8)) == MZ_OK &&
            n == len,
        "Incomplete state data");
  return Json::parse(text, [](int d, Json::parse_event_t, Json&) {
    check(d < 64, "Nested state");
    return true;
  });
}
Floats decodeFloats(const std::string& s, size_t maxSamples) {
  constexpr char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::array<int, 256> tab{};
  tab.fill(-1);
  for (int i = 0; i < 64; i++)
    tab[uint8_t(alphabet[i])] = i;
  check(s.size() % 4 == 0 && s.size() >= 4 && s.size() <= maxSamples * 6 + 8, "Invalid sample data");
  const size_t bytes = s.size() / 4 * 3 - (s.back() == '=') - (s[s.size() - 2] == '=');
  check(bytes % 4 == 0 && bytes / 4 <= maxSamples, "Invalid sample size");
  Floats result(bytes / 4);
  auto* p = (uint8_t*)result.data();
  size_t j = 0;
  unsigned v = 0;
  int bits = 0;
  for (unsigned char x : s) {
    if (x == '=')
      break;
    check(tab[x] >= 0, "Invalid sample encoding");
    v = (v << 6) | unsigned(tab[x]);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      check(j < bytes, "Invalid sample padding");
      p[j++] = uint8_t(v >> bits);
    }
  }
  check(j == bytes, "Truncated samples");
  for (float x : result)
    check(std::isfinite(x) && std::abs(x) < 1e6, "Invalid sample");
  return result;
}
static double number(const Json& j, const char* name, double a, double b) {
  double x = j.at(name).get<double>();
  check(std::isfinite(x) && x >= a && x <= b, name);
  return x;
}
static int integer(const Json& j, const char* name, int lo, int hi) {
  auto x = number(j, name, lo, hi);
  check(x == int(x), name);
  return int(x);
}
static std::string str(const Json& j, const char* name) {
  auto s = j.at(name).get<std::string>();
  check(s.size() <= 512, name);
  return s;
}
static const Json& arr(const Json& j, const char* name, size_t max) {
  const auto& a = j.at(name);
  check(a.is_array() && a.size() <= max, name);
  return a;
}
template <class T> static T named(std::string_view val, std::string_view all) {
  int i = 0;
  while (!all.empty()) {
    auto n = all.find(' ');
    if (all.substr(0, n) == val)
      return static_cast<T>(i);
    if (n == std::string_view::npos)
      break;
    all.remove_prefix(n + 1);
    ++i;
  }
  throw std::runtime_error("Unsupported Partia node, mode or port: " + std::string(val));
}
std::shared_ptr<const Bank> decodeBank(const Json& material) {
  const auto& b = material.at("bank");
  auto out = std::make_shared<Bank>();
  out->frames = integer(b, "frames", 2, 4096);
  out->stride = integer(b, "stride", 2, MaxBins + 1);
  out->duration = number(b, "duration", 1e-7, 5.01);
  out->origin = number(b, "origin", 0, 4096);
  out->step = number(b, "step", 0, 4096);
  const size_t n = out->frames * out->stride;
  out->freq = decodeFloats(b.at("freq").get_ref<const std::string&>(), n);
  out->amp = decodeFloats(b.at("amp").get_ref<const std::string&>(), n);
  out->noise = decodeFloats(b.at("noise").get_ref<const std::string&>(), out->frames * 9);
  check(out->freq.size() == n && out->amp.size() == n && out->noise.size() == size_t(out->frames * 9),
        "Bank dimension mismatch");
  const auto& c = material.at("clip");
  int rate = integer(c, "rate", 8000, 192000);
  const auto pcm = decodeFloats(c.at("pcm").get_ref<const std::string&>(), size_t(rate * 5.01));
  check(!pcm.empty(), "Missing clip");
  str(c, "name");
  return out;
}
static Lfo lfo(const Json& j) {
  Lfo o;
  o.retrigger = j.at("retrigger");
  o.once = j.at("once");
  o.active = j.at("active");
  o.shape = named<Shape>(str(j, "shape"), "sine triangle rise fall square random curve");
  o.rate = number(j, "rate", .005, 40);
  o.phase = number(j, "phase", -360, 360) / 360;
  o.step = number(j, "step", -360, 360) / 360;
  if (j.contains("smoothing"))
    o.smoothing = number(j, "smoothing", 0, 1);
  o.depth = number(j, "depth", -4800, 4800);
  o.points = arr(j, "points", 256).get<Doubles>();
  check(o.points.size() >= 2, "Empty LFO curve");
  for (auto v : o.points)
    check(std::abs(v) <= 1, "LFO points");
  if (j.contains("positions")) {
    o.positions = arr(j, "positions", 256).get<Doubles>();
    check(o.positions.size() == o.points.size() && o.positions.front() == 0 && o.positions.back() == 1,
          "LFO positions");
    for (size_t i = 1; i < o.positions.size(); ++i)
      check(o.positions[i] > o.positions[i - 1], "LFO order");
  }
  if (j.contains("bends")) {
    o.bends = arr(j, "bends", 255).get<Doubles>();
    check(o.bends.size() + 1 == o.points.size(), "LFO bends");
    for (double v : o.bends)
      check(std::abs(v) <= 1, "LFO curve");
  }
  return o;
}
static Fx effect(const Json& f, Kind k) {
  Fx x;
  if (k != Kind::eq)
    x.wet = number(f, "wet", 0, 1);
  if (k == Kind::chord) {
    const auto mode = str(f, "mode");
    check(mode == "stack" || mode == "snap", "Chord mode");
    x.stackChord = mode == "stack";
    Doubles intervals;
    for (const auto& value : arr(f, "intervals", 8)) {
      const double n = value.get<double>();
      check(n >= -36 && n <= 36 && std::floor(n) == n &&
                std::find(intervals.begin(), intervals.end(), n) == intervals.end(),
            "Chord interval");
      intervals.push_back(n);
      x.ratios.push_back(std::exp2(n / 12));
    }
    check(!intervals.empty() && intervals.front() == 0, "Chord root");
    x.tonicHz = hz(60 + (f.contains("tonic") ? integer(f, "tonic", 0, 11) : 0));
    if (f.contains("scale")) {
      for (const auto& value : arr(f, "scale", 12)) {
        const double n = value.get<double>();
        check(n >= 0 && n <= 11 && std::floor(n) == n &&
                  (x.scaleNotes.empty() ? n == 0 : n > x.scaleNotes.back()),
              "Scale degree");
        x.scaleNotes.push_back(n);
      }
      check(!x.scaleNotes.empty(), "Empty scale");
    } else if (!x.stackChord) {
      x.scaleNotes = {0, 2, 3, 5, 7, 8, 10};
    }
  } else if (k == Kind::phaser) {
    auto scale = str(f, "scale");
    x.scale = named<Scale>(scale, "harmonic hz octave");
    x.period = number(f, scale.c_str(), .05, 20000);
    x.width = number(f, "width", .01, 1);
    x.offset = number(f, "offset", -1, 1);
    x.speed = number(f, "speed", -20, 20);
    x.paused = f.at("paused");
    x.reverse = f.at("reverse");
  } else if (k == Kind::svf || k == Kind::eq) {
    x.mode = named<Mode>(str(f, "mode"), "low band high notch bell lowShelf highShelf");
    check((x.mode <= Mode::notch) == (k == Kind::svf), "Filter mode");
    x.cutoff = number(f, "cutoff", 20, 20000);
    x.q = number(f, "q", .5, 16);
    if (k == Kind::eq)
      x.boost = number(f, "boost", -18, 18);
  } else if (k == Kind::delay) {
    x.time = number(f, "time", 1, 1000);
    x.damping = number(f, "damping", 200, 20000);
    x.feedback = number(f, "feedback", 0, .84);
    x.pingPong = f.at("pingPong");
  } else {
    x.rate = number(f, "rate", 0, 10);
    x.depth = number(f, "depth", 0, 10);
    x.spread = number(f, "spread", 0, 1);
  }
  return x;
}
static Port inputPort(const std::string& p) {
  return named<Port>(
      p, "partial audio tap trigger amp gain pitch pan position morph index rate amount fm pm am rm a b add "
         "width offset speed spacing wet cutoff resonance boost depth spread time feedback damping frame "
         "warp spectrum");
}
static void readTables(const Json& raw, const Layer& l, Step& s, const WaveCache* previous) {
  const auto& u = raw.at("u");
  if (raw.contains("waveBank")) {
    check(s.kind == Kind::tone && u.contains("wave"), "Unexpected wavetable");
    auto a = std::make_shared<WaveBank>();
    const auto& v = raw.at("waveBank");
    const auto& spec = u.at("wave");
    a->frames = integer(v, "frames", 1, 256);
    a->depths = integer(v, "depths", 1, 33);
    a->live = named<Warp>(
        str(v, "live"), "off sync formant quantize bend bendDown squeeze expand pwm mirror fold drive asym");
    a->position = number(spec, "position", 0, 1);
    a->depth = number(spec, "depth", 0, 1);
    a->amount = number(spec, "amount", 0, 1);
    const size_t length = size_t(a->frames) * a->depths * WaveBank::stride;
    check(length <= 768 * WaveBank::stride, "Wavetable dimensions");
    if (v.contains("id"))
      a->id = integer(v, "id", 1, 2147483647);
    if (v.contains("data"))
      a->data =
          std::make_shared<const Floats>(decodeFloats(v.at("data").get_ref<const std::string&>(), length));
    else {
      check(previous && previous->contains(a->id), "Missing wavetable upload");
      a->data = previous->at(a->id);
    }
    check(a->data->size() == length, "Incomplete wavetable");
    s.wave = std::move(a);
  } else if (u.contains("wave")) {
    const auto& spec = u.at("wave");
    check(s.kind == Kind::tone && spec.at("source") == "sine" && spec.at("warp") == "off" &&
              spec.at("spectral") == "off",
          "Missing wavetable");
  }
  if (!raw.contains("cycles"))
    return;
  check(s.kind == Kind::osc && u.value("cycle", false), "Unexpected periodic cache");
  auto a = std::make_shared<CycleBank>();
  const auto& v = raw.at("cycles");
  a->tuning = number(v, "tuning", 0, std::numeric_limits<double>::max());
  a->stride = integer(v, "stride", 1, 524288);
  a->active = integer(v, "active", 0, MaxBins * 8);
  a->pan = number(v, "pan", -2, 2);
  a->amplitudes = arr(v, "amplitudes", MaxBins).get<Doubles>();
  a->initial = arr(v, "initial", MaxBins).get<Doubles>();
  check(a->amplitudes.size() == l.ids.size() && a->initial.size() == l.ids.size(), "Cycle history shape");
  for (double x : a->amplitudes)
    check(x >= 0 && x <= 6, "Cycle amplitude");
  for (double x : a->initial)
    check(std::abs(x) <= 1, "Cycle phase");
  a->harmonics = arr(v, "harmonics", MaxBins).get<std::vector<int>>();
  a->rows = arr(v, "rows", 8).get<std::vector<int>>();
  a->top = arr(v, "top", 16).get<std::vector<int>>();
  a->starts = arr(v, "start", 16).get<std::vector<int>>();
  a->sizes = arr(v, "size", 16).get<std::vector<int>>();
  check(a->harmonics.size() == l.ids.size() && int(a->rows.size()) == s.copies && !a->top.empty() &&
            a->sizes.size() == a->top.size() && a->starts.size() == a->top.size(),
        "Cycle bank shape");
  for (int h : a->harmonics)
    check(h > 0 && h <= 512, "Harmonic index");
  for (int row : a->rows)
    check(row >= 0 && row < s.copies, "Cycle row");
  for (size_t i = 0; i < a->top.size(); i++) {
    int size = a->sizes[i];
    check(size >= 4 && size <= 32768 && !(size & (size - 1)) && a->starts[i] >= 0 &&
              a->starts[i] <= a->stride - size && a->top[i] > 0 && a->top[i] <= 512,
          "Cycle band");
  }
  const size_t length = size_t(a->stride) * (1 + *std::max_element(a->rows.begin(), a->rows.end()));
  a->data = decodeFloats(v.at("data").get_ref<const std::string&>(), length);
  check(a->data.size() == length, "Incomplete cycle bank");
  s.cycles = std::move(a);
}
// Match the unsigned 32-bit mixer in src/dsp/unison.ts. Keying the blur by
// partial ID lets a note keep its tuning when a group is split or reordered.
static double blurNoise(uint32_t seed, uint32_t id) {
  uint32_t x = seed + (id + 1) * 0x9e3779b9u;
  x = (x ^ (x >> 16)) * 0x7feb352du;
  x = (x ^ (x >> 15)) * 0x846ca68bu;
  return double(x ^ (x >> 16)) / 2147483648. - 1;
}
static void unison(Step& s, const Json& raw, const Layer& l) {
  auto& u = raw.at("u");
  if (!u.contains("unison")) {
    s.stack.emplace_back();
    return;
  }
  const auto& v = u.at("unison");
  s.copies = integer(v, "count", 1, 8);
  double detune = number(v, "detune", 0, 100), width = number(v, "width", 0, 1);
  double disperse = number(v, "phase", 0, 1);
  double corr = std::exp(-detune / 2 - disperse * 6);
  double norm = 1 / std::sqrt(s.copies * (1 + (s.copies - 1) * corr));
  const Json* recipe = nullptr;
  if (raw.contains("unisonPlan")) {
    const auto& plan = raw.at("unisonPlan");
    recipe = &arr(plan, "voices", 8);
    check(recipe->size() == size_t(s.copies), "Unison voice count");
    norm = number(plan, "norm", .125, 1);
  } else {
    // PAN1 files from 0.9 only contain the four original parameters.
    check(v.value("mode", "classic") == "classic" && !v.contains("seed") && !v.contains("hz") &&
              !v.contains("voices"), "Missing unison plan");
  }
  const auto bins = s.kind == Kind::tone ? size_t(1) : l.ids.size();
  s.stack.reserve(s.copies);
  for (int k = 0; k < s.copies; ++k) {
    auto& a = s.stack.emplace_back();
    double pos = s.copies == 1 ? 0 : k * 2. / (s.copies - 1) - 1;
    double cents = pos * detune, scatter = k ? disperse : 0, blur = 0;
    uint32_t seed = 0;
    a.pan = pos * width;
    a.gain = norm;
    if (recipe) {
      const auto& r = recipe->at(k);
      cents = number(r, "cents", -1200, 1200);
      a.offset = number(r, "hz", -100, 100);
      a.pan = number(r, "pan", -1, 1);
      a.gain *= gain(number(r, "gain", -96, 12));
      a.angle = number(r, "phase", -.5, .5);
      scatter = number(r, "scatter", 0, 1);
      blur = number(r, "blur", 0, 30);
      seed = unsigned(integer(r, "seed", 0, 131071));
    }
    a.ratio = std::exp2(cents / 1200);
    double pa = (1 + a.pan) * Tau / 8;
    a.left = a.pan == 1 ? 0 : std::cos(pa);
    a.right = std::sin(pa);
    if (scatter) {
      a.phases.resize(bins);
      for (size_t j = 0; j < bins; ++j)
        a.phases[j] = a.angle + scatter * (wrap(k * .61803398875 + j * .17320508076) - .5);
    }
    if (blur) {
      a.ratios.resize(bins);
      for (size_t j = 0; j < bins; ++j) {
        unsigned id = s.kind == Kind::tone ? 1u : unsigned(l.ids[j]);
        a.ratios[j] = std::exp2((cents + blur * blurNoise(seed, id)) / 1200);
      }
    }
  }
}
static Step step(const Json& raw, const Json& g, const Layer& l, int& numCords, const WaveCache* previous) {
  const auto& u = raw.at("u");
  Step s;
  s.id = str(u, "id");
  auto kind = str(u, "kind");
  s.kind = named<Kind>(kind, "source osc tone env lfo velocity key macro random gate constant math mix vca "
                             "balance filter drive residue receive out ratio shift low high prism tilt comb "
                             "limit pluck spread gain phaser chord svf eq chorus delay");
  s.sustain = raw.value("sustain", false);
  s.tail = raw.value("tail", false);
  s.on = u.at("on");
  s.trim = number(u, "trim", -96, 24);
  s.value = number(u, "value", -20000, 20000);
  s.pan = number(u, "pan", -1, 1);
  if (s.kind == Kind::env) {
    const auto& e = (u.contains("env") ? u : g).at("env");
    s.env = {number(e, "a", 0, 10), number(e, "d", 0, 12), number(e, "s", 0, 1), number(e, "r", 0, 12)};
  } else if (s.kind == Kind::lfo) {
    s.lfo = lfo((u.contains("lfo") ? u : g).at("lfo"));
    uint32_t h = 2166136261u;
    for (unsigned char ch : l.id + ":" + s.id)
      h = (h ^ ch) * 16777619u;
    s.lfo.stream = mix32(h);
  } else if (s.kind >= Kind::phaser) {
    const auto& fx = u.at("fx");
    check(fx.at("kind") == kind, "FX mismatch");
    s.fx = effect(fx, s.kind);
  } else if (s.kind >= Kind::ratio && s.kind <= Kind::gain) {
    const auto& op = raw.at("op");
    check(op.at("kind") == kind && op.at("id") == s.id, "Operator mismatch");
    s.lo = number(raw, "lo", -20000, 20000);
    s.hi = number(raw, "hi", s.lo, 20000);
    s.on = op.at("on");
    s.value = number(op, "value", s.lo, s.hi);
    if (s.kind == Kind::comb || s.kind == Kind::ratio)
      check(s.lo > 0, "Operator scale");
  } else if (s.oscillator()) {
    unison(s, raw, l);
    readTables(raw, l, s, previous);
  }
  bool ctrl = s.kind >= Kind::env && s.kind <= Kind::math;
  check(ctrl == (int(l.steps.size()) < l.control), "Control order");
  const auto& feeds = raw.at("inputs");
  check(feeds.is_object(), "Invalid inputs");
  for (auto& [name, ins] : feeds.items()) {
    auto port = inputPort(name);
    check(ins.is_array() && !ins.empty(), "Missing port source");
    for (const auto& f : ins) {
      check(++numCords <= 160, "Too many cords");
      int i = integer(f, "src", 0, int(l.steps.size()) - 1);
      bool sound = port == Port::audio || port == Port::tap || (port >= Port::fm && port <= Port::rm);
      check(port == Port::partial ? l.steps[i].partialNode()
            : sound               ? (i >= l.control && !l.steps[i].partialNode())
                                  : i < l.control,
            "Signal mismatch");
      if (port == Port::partial)
        check(s.kind != Kind::tone, "Wavetable oscillator cannot take a partial bank");
      if (port >= Port::frameCV)
        check(s.kind == Kind::tone, "Expected wavetable control port");
      s.in[port].push_back({i, number(f, "depth", -24000, 24000)});
    }
  }
  return s;
}
static Route route(const Json& d, const Json& routes, const Layer& l, const Plan& plan, int dest, bool mod) {
  Route r;
  r.src = integer(d, "src", 0, mod ? int(plan.layers.size()) - 1 : dest - 1);
  const auto& src = plan.layers[r.src];
  const auto& b = routes.at(integer(d, "route", 0, int(routes.size()) - 1));
  check(b.at("from") == src.id && b.at("to") == l.id, "Route mismatch");
  r.id = str(b, "id");
  r.depth = number(b, "depth", -24000, 24000);
  r.unit = b.at("unit");
  auto kind = str(b, "kind");
  if (mod) {
    check(kind == "control", "Modulation route");
    r.control = integer(d, "control", -1, src.control - 1);
    r.step = number(b, "step", -360, 360) / 360;
    r.controls = named<Control>(str(b, "controls"), "lfo env master velocity macro key random follower");
    r.target = named<Target>(str(b, "target"), "gain pitch pan morph position rate index module");
    r.module = str(b, "module");
    r.path = str(b, "path");
  } else if (kind == "audio") {
    r.port = Port::audio;
    check(r.depth <= 128, "Invalid audio send gain");
  } else {
    r.port = inputPort(kind);
    check(src.tapped && r.port >= fm && r.port <= rm, "Invalid matrix source");
    const auto& a = d.at("matrix");
    auto& m = r.matrix;
    size_t len = src.ids.size() * l.ids.size();
    m.rows = arr(a, "rows", l.ids.size() + 1).get<std::vector<int>>();
    m.cols = arr(a, "cols", len).get<std::vector<int>>();
    m.weights = arr(a, "weights", len).get<Doubles>();
    m.shared = a.at("shared");
    check(m.rows.size() == l.ids.size() + 1 && m.cols.size() == m.weights.size() && m.rows.front() == 0 &&
              m.rows.back() == int(m.cols.size()) && std::is_sorted(m.rows.begin(), m.rows.end()),
          "Invalid matrix structure");
    for (int k : m.cols)
      check(k >= 0 && k < int(src.ids.size()), "Bad matrix index");
    for (double v : m.weights)
      check(std::abs(v) <= 2, "Invalid matrix weight");
  }
  return r;
}
Plan readPlan(const Json& data, std::shared_ptr<const Bank> bank, const WaveCache* previous) {
  const auto& p = data.at("patch");
  check((data.at("format") == 1 || data.at("format") == 2) && p.at("schema") == 4, "Unknown graph schema");
  Plan out;
  out.signature = data.at("signature");
  out.name = str(p, "name");
  out.factory = integer(data, "factory", -1, 65535);
  out.quality = integer(p, "quality", 1, 4);
  check(out.quality != 3, "Invalid quality");
  out.ref = integer(p, "ref", 0, 127);
  auto voices = number(p, "voices", 0, 9007199254740991.);
  check(std::floor(voices) == voices, "Voice limit");
  out.voices = uint64_t(voices);
  out.frozen = p.at("frozen");
  out.loop = p.at("loop");
  out.master = lfo(p.at("master"));
  for (int i = 0; i < ParamCount; ++i)
    out.params[i] = number(p, keys[i], lows[i], highs[i]);
  for (const auto& part : arr(p, "partials", MaxBins)) {
    out.partials.push_back({integer(part, "id", 1, MaxBins), number(part, "ratio", .00001, 10000),
                            number(part, "amp", 0, 4), number(part, "phase", -360, 360) / 360});
  }
  check(!out.partials.empty() && bank && bank->stride == int(out.partials.size()) + 1,
        "Source/partial dimension mismatch");
  out.bank = std::move(bank);
  const auto& groups = arr(p, "groups", MaxLayers);
  const auto& layers = arr(data, "layers", MaxLayers);
  const auto& routes = arr(p, "routes", 16);
  check(layers.size() == groups.size() && !groups.empty(), "Missing group");
  for (const auto& d : layers) {
    Layer l;
    const auto& g = groups.at(integer(d, "group", 0, int(groups.size()) - 1));
    l.id = str(g, "id");
    l.active = g.at("active");
    l.solo = g.at("solo");
    l.mute = g.at("mute");
    l.output = g.at("output");
    l.follow = g.at("follow");
    l.tapped = d.at("tapped");
    l.morph = number(g, "morph", 0, 1);
    l.posOffset = number(g, "posOffset", -1, 1);
    l.pan = number(g, "pan", -1, 1);
    l.gain = gain(number(g, "gain", -96, 24));
    l.tune = number(g, "tune", -48, 48) + number(g, "cents", -200, 200) / 100;
    l.receiveDb = number(g, "receiveDb", -96, 24);
    l.noise = number(g, "noise", 0, 2);
    l.source = integer(d, "source", -1, int(out.layers.size()) - 1);
    l.slots = arr(d, "slots", MaxBins).get<std::vector<int>>();
    l.ids = arr(d, "ids", MaxBins).get<std::vector<int>>();
    l.ranks = arr(d, "ranks", MaxBins).get<std::vector<int>>();
    check(l.ids.size() == l.slots.size() && l.ids.size() == l.ranks.size(), "Invalid slots");
    if (l.source >= 0) {
      l.inherited = arr(d, "inherited", MaxBins).get<std::vector<int>>();
      check(l.inherited.size() == l.ids.size(), "Inheritance");
    }
    for (size_t j = 0; j < l.ids.size(); j++) {
      check(out.partials.at(l.slots[j]).id == l.ids[j] && l.ranks[j] >= 0 && l.ranks[j] < MaxBins,
            "Lost partial identity");
      if (l.source >= 0)
        check(out.layers[l.source].ids.at(l.inherited[j]) == l.ids[j], "Inherited slot");
    }
    const auto& steps = arr(d, "steps", 64);
    int n = int(steps.size()), cords = 0;
    l.control = integer(d, "control", 0, n - 1);
    for (const auto& raw : steps) {
      auto u = step(raw, g, l, cords, previous);
      // Derive dimensions from the validated connections, including older
      // host states with no row metadata. Never trust a serialized stride.
      if (u.kind == Kind::source && l.source >= 0) {
        const auto& source = out.layers[l.source];
        u.rows = source.steps[source.bus].rows;
      } else if (!u.in[Port::partial].empty()) {
        u.rows = l.steps[u.in[Port::partial][0].src].rows;
        if (u.kind == Kind::chord && u.on && u.fx.stackChord)
          u.rows *= int(u.fx.ratios.size());
      }
      check(u.rows <= 64 && (!u.cycles || u.rows == 1), "Invalid partial row count");
      check(!raw.contains("rows") || raw.at("rows") == u.rows, "Inconsistent partial rows");
      if (u.kind == Kind::env)
        out.release = std::max(out.release, u.env.r);
      if (l.active && u.tail)
        out.hasTail = true;
      l.steps.push_back(std::move(u));
    }
    l.bus = integer(d, "bus", 0, n - 1);
    l.primaryLfo = integer(d, "primaryLfo", -1, l.control - 1);
    l.tap = integer(d, "tap", -1, n - 1);
    check(l.steps[l.bus].kind == Kind::out && (l.tap < 0 || l.steps[l.tap].kind == Kind::osc), "Bus or tap");
    out.solo |= l.active && l.solo;
    out.layers.push_back(std::move(l));
  }
  int total = 0;
  for (int i = 0; i < int(out.layers.size()); i++) {
    auto& l = out.layers[i];
    const auto& d = layers[i];
    for (const auto& r : arr(d, "mods", 16))
      l.mods.push_back(route(r, routes, l, out, i, true));
    for (const auto& r : arr(d, "sends", 16)) {
      auto item = route(r, routes, l, out, i, false);
      check(item.port != Port::audio, "Matrix expected");
      l.sends.push_back(std::move(item));
    }
    for (const auto& r : arr(d, "audio", 16)) {
      auto item = route(r, routes, l, out, i, false);
      check(item.port == Port::audio, "Audio route expected");
      l.audio.push_back(std::move(item));
    }
    total += int(l.mods.size() + l.sends.size() + l.audio.size());
  }
  check(total <= 16, "Too many routes");
  return out;
}
size_t Plan::storage(double sampleRate) const {
  size_t bytes = 0;
  for (const auto& l : layers) {
    auto n = l.ids.size();
    bytes += n * (24 * l.steps[l.bus].rows + (l.tapped ? 1024 : 0) + (!l.sends.empty() ? 2048 : 0));
    for (const auto& s : l.steps) {
      bytes += 2048 + 48 * (s.kind == Kind::tone ? 1 : n * s.rows) * s.copies;
      if (s.kind == Kind::delay || s.kind == Kind::chorus)
        bytes += size_t(sampleRate * quality * 8 * (s.kind == Kind::delay ? 1 : .023)) + 16;
    }
  }
  return bytes;
}
} // namespace partia
