#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <span>
#include <string>
#include <vector>
#include <utility>

namespace partia {
constexpr int Q = 128, Harmonics = 512, MaxBins = 544, MaxLayers = 8;
constexpr double Tau = 6.283185307179586476925286766559;
using Block = std::array<float, Q>;
using Floats = std::vector<float>;
using Doubles = std::vector<double>;
inline double clamp(double x, double a = 0, double b = 1) {
  return std::clamp(x, a, b);
}
inline double gain(double db) {
  return db <= -96 ? 0 : std::pow(10., db * .05);
}
inline double hz(double note) {
  return 440 * std::exp2((note - 69) / 12);
}
inline double wrap(double x) {
  return x - std::floor(x);
}
inline double smooth(double x) {
  x = clamp(x);
  return x * x * (3 - 2 * x);
}
inline double guard(double f, double sr) {
  return f <= 8 || f >= sr * .495 ? 0 : smooth((f - 8) / 10) * smooth((sr * .495 - f) / (sr * .065));
}
inline float limit(float x) {
  if (!std::isfinite(x))
    return 0;
  return std::abs(x) <= .86 ? x : std::copysign(.86 + .125 * std::tanh((std::abs(x) - .86) / .125), x);
}
inline const std::array<double, 16385> sineTable = [] {
  std::array<double, 16385> a{};
  for (size_t i = 0; i < a.size(); ++i)
    a[i] = std::sin(i * Tau / 16384);
  return a;
}();
inline double sine(double p) {
  if (!std::isfinite(p))
    return 0;
  double x = wrap(p) * 16384;
  int i = std::min(16383, int(x));
  return sineTable[i] + (x - i) * (sineTable[i + 1] - sineTable[i]);
}

enum class Kind {
  source,
  osc,
  tone,
  env,
  lfo,
  velocity,
  key,
  macro,
  random,
  gate,
  constant,
  math,
  mix,
  vca,
  balance,
  filter,
  drive,
  residue,
  receive,
  out,
  ratio,
  shift,
  low,
  high,
  prism,
  tilt,
  comb,
  limit,
  pluck,
  spread,
  gain,
  phaser,
  chord,
  svf,
  eq,
  chorus,
  delay
};
enum Port {
  partial,
  audio,
  tap,
  trigger,
  amp,
  gainCV,
  pitch,
  pan,
  position,
  morph,
  index,
  rate,
  amount,
  fm,
  pm,
  am,
  rm,
  inA,
  inB,
  add,
  width,
  offset,
  speed,
  spacing,
  wet,
  cutoff,
  resonance,
  boost,
  depth,
  spread,
  timeCV,
  feedback,
  damping,
  frameCV,
  warpCV,
  spectrumCV,
  numPorts
};
enum class Target { gain, pitch, pan, morph, position, rate, index, module };
enum class Control { lfo, env, master, velocity, macro, key, random, follower };
enum class Shape { sine, triangle, rise, fall, square, random, curve };
enum class Scale { harmonic, hz, octave };
enum class Mode { low, band, high, notch, bell, lowShelf, highShelf };
enum Param { Morph, Macro, Level, Position, Speed, Noise, ParamCount };
using Params = std::array<double, ParamCount>;
constexpr const char* keys[] = {"morph", "macro", "level", "position", "speed", "noise"};
constexpr const char* names[] = {"Morph", "Macro", "Output", "Position", "Playback Speed", "Noise"};
constexpr Params lows = {0, 0, -96, 0, -4, 0}, highs = {1, 1, 12, 1, 4, 2};
constexpr Params initial = {.38, .5, -8, .115, 1, .6};
struct Partial {
  int id;
  double ratio, amp, phase;
};
struct Env {
  double a = .01, d = .3, s = .8, r = .2;
  double eval(double t) const {
    const auto attack = std::max(.003, a);
    if (t < attack)
      return t / attack;
    const double v = 1 - clamp((t - attack) / std::max(.003, d));
    return s + (1 - s) * v * v;
  }
  double release(double t, double start) const {
    double v = 1 - clamp(t / std::max(.007, r));
    return start * v * v;
  }
};
// Same counter-based sample-and-hold as src/dsp/random.ts. No generator
// advances on a read, so multiple routes agree even with a phase offset.
inline uint32_t mix32(uint32_t x) {
  x = (x ^ (x >> 16)) * 0x7feb352du;
  x = (x ^ (x >> 15)) * 0x846ca68bu;
  return x ^ (x >> 16);
}
struct Lfo {
  uint32_t stream = 0;
  bool retrigger = true, active = false, once = false;
  Shape shape = Shape::sine;
  double rate = 1, phase = 0, step = 0, depth = 0, smoothing = 0;
  Doubles points, positions, bends;
  double tracePosition(double clock) const {
    const double t = clock + phase;
    return once ? 0. : smoothing ? t : std::floor(t);
  }
  double eval(double t, uint32_t seed) const {
    const double x = once ? clamp(t) : wrap(t);
    switch (shape) {
    case Shape::sine:
      return sine(x);
    case Shape::triangle:
      return 4 * std::abs(x - std::floor(x + .25) - .25) - 1;
    case Shape::rise:
      return 2 * x - 1;
    case Shape::fall:
      return 1 - 2 * x;
    case Shape::square:
      return x < .5 ? 1 : -1;
    case Shape::random: {
      const uint32_t index = once ? 0u : uint32_t(int64_t(std::floor(t)));
      const double a = double(mix32(seed + (index + 1u) * 0x9e3779b9u)) / 2147483648. - 1;
      if (once || !smoothing || x <= 1 - smoothing)
        return a;
      const double b = double(mix32(seed + (index + 2u) * 0x9e3779b9u)) / 2147483648. - 1;
      return a + (b - a) * smooth((x - (1 - smoothing)) / smoothing);
    }
    case Shape::curve: {
      int n = int(points.size()) - 1;
      int i = positions.empty()
                  ? std::min(n - 1, int(x * n))
                  : std::clamp(
                        int(std::upper_bound(positions.begin(), positions.end(), x) - positions.begin()) - 1,
                        0, n - 1);
      double f = positions.empty() ? x * n - i : (x - positions[i]) / (positions[i + 1] - positions[i]);
      double b = bends.empty() ? 0 : bends[i];
      double u = b > 0 ? std::pow(f, 1 + 7 * b) : b < 0 ? 1 - std::pow(1 - f, 1 - 7 * b) : f;
      return points[i] + (points[i + 1] - points[i]) * u;
    }
    }
    return 0;
  }
};
struct Fx {
  bool stackChord = false;
  double tonicHz = 0;
  Doubles scaleNotes, ratios;
  Scale scale{};
  Mode mode{};
  bool paused = false, reverse = false, pingPong = false;
  double period = 6, width = .6, offset = .5, speed = .32, wet = 1, q = .71, cutoff = 1200, boost = 0;
  double rate = .45, depth = 3, spread = .5, time = 250, feedback = .38, damping = 8000;
};
struct Feed {
  int src;
  double depth;
};
// Compiled off the audio thread. All notes share this immutable layout.
struct Subvoice {
  double ratio = 1, offset = 0, pan = 0, angle = 0, gain = 1;
  double left = std::cos(Tau / 8), right = std::sin(Tau / 8);
  Doubles ratios, phases;
};
enum class Warp {
  off,
  sync,
  formant,
  quantize,
  bend,
  bendDown,
  squeeze,
  expand,
  pwm,
  mirror,
  fold,
  drive,
  asym
};
struct WaveBank {
  static constexpr int sizes[] = {64, 64, 64, 64, 64, 128, 256, 512, 1024, 2048, 2048};
  static constexpr int starts[] = {0, 64, 128, 192, 256, 320, 448, 704, 1216, 2240, 4288};
  static constexpr int stride = 6336;
  int frames = 1, depths = 1, id = 0;
  Warp live = Warp::off;
  double position = 0, depth = 0, amount = 0;
  std::shared_ptr<const Floats> data;
};
struct CycleBank {
  double tuning = 1;
  int stride = 0, active = 0;
  double pan = 0;
  Doubles amplitudes, initial;
  std::vector<int> harmonics, top, sizes, starts, rows;
  Floats data;
};
struct Step {
  std::string id;
  Kind kind{};
  bool on = true, sustain = false, tail = false;
  double value = 0, trim = 0, pan = 0, lo = 0, hi = 1;
  int copies = 1, rows = 1;
  std::vector<Subvoice> stack;
  std::shared_ptr<const WaveBank> wave;
  std::shared_ptr<const CycleBank> cycles;
  Env env;
  Lfo lfo;
  Fx fx;
  std::array<std::vector<Feed>, numPorts> in;
  bool partialNode() const { return kind == Kind::source || (kind >= Kind::ratio && kind <= Kind::chord); }
  bool oscillator() const { return kind == Kind::osc || kind == Kind::tone; }
};
struct Matrix {
  bool shared = false;
  std::vector<int> rows, cols;
  Doubles weights;
};
struct Route {
  int src = -1, control = -1;
  std::string id, module, path;
  Port port = Port::audio;
  Control controls = Control::lfo;
  Target target = Target::gain;
  double depth = 0, step = 0;
  bool unit = false;
  Matrix matrix;
};
struct Layer {
  std::string id;
  bool active = true, mute = false, solo = false, output = true, follow = true, tapped = false;
  double morph = 0, posOffset = 0, pan = 0, tune = 0, noise = 0, gain = 0, receiveDb = 0;
  int bus = -1, control = 0, primaryLfo = -1, tap = -1, source = -1;
  std::vector<int> ids, ranks, slots, inherited;
  std::vector<Step> steps;
  std::vector<Route> sends, audio, mods;
};
struct Bank {
  int frames = 0, stride = 0;
  double duration = 0, origin = 0, step = 0;
  Floats freq, amp, noise;
};
struct Plan {
  std::string name, signature;
  int quality = 1, ref = 57, factory = -1;
  uint64_t voices = 16;
  bool frozen = true, loop = false, hasTail = false, solo = false;
  double release = 0;
  Params params{};
  std::vector<Partial> partials;
  Lfo master;
  std::vector<Layer> layers;
  std::shared_ptr<const Bank> bank;
  size_t storage(double rate) const;
};
} // namespace partia
