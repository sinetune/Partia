#pragma once
#include "model.hpp"

namespace partia {
// Mirror src/dsp/wave-read.ts. Web and native use the same prefiltered
// cycles. Only the moving playback coordinates are computed per note.
inline double periodic(const float* data, int n, double phase) {
  if (!std::isfinite(phase))
    return 0;
  const double x = wrap(phase) * n;
  const int i = int(x), mask = n - 1;
  const double t = x - i, p = data[(i - 1) & mask], q = data[i & mask], r = data[(i + 1) & mask],
               s = data[(i + 2) & mask];
  return q +
         t * ((-2 * p - 3 * q + 6 * r - s) / 6 + t * ((p - 2 * q + r) / 2 + t * ((s - p) + 3 * (q - r)) / 6));
}
inline double warpPhase(Warp mode, double x, double a) {
  switch (mode) {
  case Warp::sync:
    return x * (1 + 7 * a);
  case Warp::formant:
    return x * (1 + 5 * a);
  case Warp::quantize: {
    const double steps = std::exp2(11 - 9 * a);
    return x + (std::floor(x * steps + .5) / steps - x) * a;
  }
  case Warp::bend:
    return x / (1 + 7 * a * (1 - x));
  case Warp::bendDown:
    return x * (1 + 7 * a) / (1 + 7 * a * x);
  case Warp::squeeze:
  case Warp::expand: {
    const double t = 2 * x - 1, u = 1 + 6 * a;
    return .5 + .5 * (mode == Warp::squeeze ? t * u / (1 + (u - 1) * std::abs(t))
                                            : t / (u - (u - 1) * std::abs(t)));
  }
  case Warp::pwm: {
    const double mid = .5 - .46 * a;
    return x < mid ? .5 * x / mid : .5 + .5 * (x - mid) / (1 - mid);
  }
  case Warp::mirror:
    return x * (1 - a) + a * (1 - std::abs(2 * x - 1));
  default:
    return x;
  }
}
inline double warpValue(Warp mode, double x, double y, double a) {
  if (a == 0)
    return y;
  switch (mode) {
  case Warp::formant:
    return y * (1 - a * (.5 + .5 * std::cos(Tau * x)));
  case Warp::fold:
    return 1 - 4 * std::abs(wrap((y * (1 + 6 * a) + 1) * .25) - .5);
  case Warp::drive:
    return y * (1 + 8 * a) / (1 + 8 * a * std::abs(y));
  case Warp::asym:
    return y * (1 + (y > 0 ? 4 * a : 0)) / (1 + 4 * a * std::abs(y));
  default:
    return y;
  }
}
inline double waveBand(double f, double sr, Warp mode, double a) {
  double slope = 1;
  switch (mode) {
  case Warp::sync:
  case Warp::bend:
  case Warp::bendDown:
    slope += 7 * a;
    break;
  case Warp::squeeze:
  case Warp::expand:
  case Warp::fold:
    slope += 6 * a;
    break;
  case Warp::pwm:
    slope = 1 / (1 - .92 * a);
    break;
  case Warp::formant:
    slope += 5 * a;
    break;
  case Warp::mirror:
    slope += a;
    break;
  case Warp::quantize:
  case Warp::drive:
  case Warp::asym:
    slope += 2 * a;
    break;
  default:
    break;
  }
  const double limit = sr * .49 / std::max(1., f * slope);
  const int level = int(clamp(std::floor(std::log2(limit)), 0, 10));
  return level == 0 ? 0 : level - 1 + clamp((limit / (1 << level) - 1) * 5);
}
inline double frameAt(const WaveBank& b, int level, double phase, double pos, double depth) {
  const double x = pos * (b.frames - 1), y = depth * (b.depths - 1);
  const int fi = int(x), di = int(y), n = b.sizes[level];
  const double fx = x - fi, fy = y - di;
  const float* data = b.data->data() + (di * b.frames + fi) * b.stride + b.starts[level];
  double v = periodic(data, n, phase);
  if (fx)
    v += (periodic(data + b.stride, n, phase) - v) * fx;
  if (fy) {
    data += b.frames * b.stride;
    double w = periodic(data, n, phase);
    if (fx)
      w += (periodic(data + b.stride, n, phase) - w) * fx;
    v += (w - v) * fy;
  }
  return v;
}
inline double readWave(const WaveBank& b, double phase, double band, double pos, double depth,
                       double amount) {
  if (!std::isfinite(phase + band + pos + depth + amount))
    return 0;
  const double x = wrap(phase), p = b.live == Warp::off ? x : warpPhase(b.live, x, amount);
  const int level = int(band);
  const double t = band - level;
  double y = frameAt(b, level, p, pos, depth);
  if (t)
    y += (frameAt(b, level + 1, p, pos, depth) - y) * t;
  return b.live == Warp::off ? y : warpValue(b.live, x, y, amount);
}

struct CycleState {
  double root = 0, volume = 0;
  bool full = false;
  std::array<int, 8> covered{};
  int render(const Step& s, double pitch, double age, double pan, double level, double ka, double sr,
             int count, Block& left, Block& right) {
    const auto& bank = *s.cycles;
    const double end = volume + (level - volume) * ka, step = (end - volume) / count;
    int used = 0;
    root = pitch;
    full = true;
    for (int k = 0; k < s.copies; k++) {
      const auto& lane = s.stack[k];
      const double f = pitch * bank.tuning * lane.ratio;
      int b = int(bank.top.size()) - 1;
      while (b >= 0 && f * bank.top[b] > sr * .43)
        --b;
      if (b != int(bank.top.size()) - 1 || f < 18)
        full = false;
      if (b < 0 || f < 18) {
        covered[k] = 0;
        continue;
      }
      const auto* data = bank.data.data() + bank.stride * bank.rows[k] + bank.starts[b];
      const double p = clamp(pan + lane.pan, -1, 1), pa = (1 + p) * Tau / 8;
      const double gl = (p == 1 ? 0 : std::cos(pa)) * lane.gain, gr = std::sin(pa) * lane.gain;
      const double delta = f / sr;
      double phase = wrap(age * f), v = volume;
      covered[k] = bank.top[b];
      used++;
      for (int t = 0; t < count; t++) {
        const double sample = v * periodic(data, bank.sizes[b], phase);
        left[t] = float(left[t] + sample * gl);
        right[t] = float(right[t] + sample * gr);
        phase += delta;
        v += step;
      }
    }
    volume = end;
    return used;
  }
};
} // namespace partia
