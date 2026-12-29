#pragma once
#include "model.hpp"

namespace partia {
// Native counterparts of effects.ts. All history is per note and processor.
struct FilterState {
  struct C {
    double g = 0, k = 0, dry = 0, band = 0, low = 0;
  } from;
  double l1 = 0, l2 = 0, r1 = 0, r2 = 0;
  bool ringing = false;
  void run(Block& L, Block& R, int n, double sr, const Fx& fx, double f, double q, double amount) {
    C to{std::tan(Tau * .5 * f / sr), 1 / q, 1, 0, 0};
    const double a = std::pow(10., amount / 40);
    switch (fx.mode) {
    case Mode::low:
      to.dry = 1 - amount;
      to.low = amount;
      break;
    case Mode::band:
      to.dry = 1 - amount;
      to.band = to.k * amount;
      break;
    case Mode::high:
      to.band = -to.k * amount;
      to.low = -amount;
      break;
    case Mode::notch:
      to.band = -to.k * amount;
      break;
    case Mode::bell:
      to.k /= a;
      to.band = to.k * (a * a - 1);
      break;
    case Mode::lowShelf:
      to.g /= std::sqrt(a);
      to.band = to.k * (a - 1);
      to.low = a * a - 1;
      break;
    case Mode::highShelf:
      to.g *= std::sqrt(a);
      to.dry = a * a;
      to.band = to.k * a * (1 - a);
      to.low = 1 - to.dry;
      break;
    }
    C v = from.g ? from : to;
    const double dg = (to.g - v.g) / n, dk = (to.k - v.k) / n, dd = (to.dry - v.dry) / n,
                 db = (to.band - v.band) / n, dl = (to.low - v.low) / n;
    for (int i = 0; i < n; i++) {
      v.g += dg;
      v.k += dk;
      v.dry += dd;
      v.band += db;
      v.low += dl;
      const double inv = 1 / (1 + v.g * (v.g + v.k));
      double lb = (l1 + v.g * (L[i] - l2)) * inv, rb = (r1 + v.g * (R[i] - r2)) * inv;
      double ll = l2 + v.g * lb, rl = r2 + v.g * rb;
      l1 = 2 * lb - l1;
      l2 = 2 * ll - l2;
      r1 = 2 * rb - r1;
      r2 = 2 * rl - r2;
      L[i] = float(v.dry * L[i] + v.band * lb + v.low * ll);
      R[i] = float(v.dry * R[i] + v.band * rb + v.low * rl);
    }
    from = to;
    ringing =
        (to.band || to.low) && std::max({std::abs(l1), std::abs(l2), std::abs(r1), std::abs(r2)}) > 1e-5;
  }
};

struct TimeState {
  Floats left, right;
  int pos = 0, remaining = 0;
  double phase = 0, loL = 0, loR = 0, a = 0, b = 0, c = 0, wet = 0, target = 0;
  bool ready = false;
  void prepare(Kind kind, double sr) {
    size_t n = size_t(std::ceil((kind == Kind::delay ? 1. : .023) * sr)) + 2;
    left.resize(n);
    right.resize(n);
  }
  void reset() {
    if (!ready)
      return;
    std::fill(left.begin(), left.end(), 0);
    std::fill(right.begin(), right.end(), 0);
    pos = remaining = 0;
    phase = loL = loR = target = 0;
    ready = false;
  }
  double read(const Floats& buf, double age) const {
    double at = pos - age;
    if (at < 0)
      at += buf.size();
    if (!(at >= 0 && at < buf.size()))
      return 0;
    size_t i = size_t(at), j = i + 1 == buf.size() ? 0 : i + 1;
    return buf[i] + (double(buf[j]) - buf[i]) * (at - i);
  }
  void adopt(const TimeState& old, double oldRate, double rate) {
    reset();
    if (!old.ready)
      return;
    a = old.a;
    b = old.b;
    c = old.c;
    wet = old.wet;
    phase = old.phase;
    loL = old.loL;
    loR = old.loR;
    target = old.target;
    ready = true;
    double ratio = oldRate / rate;
    remaining = int(std::ceil(old.remaining / ratio));
    if (rate == oldRate && left.size() == old.left.size()) {
      pos = old.pos;
      std::copy(old.left.begin(), old.left.end(), left.begin());
      std::copy(old.right.begin(), old.right.end(), right.begin());
    } else {
      for (size_t age = 1; age * ratio < old.left.size() - 1 && age < left.size(); age++) {
        left[left.size() - age] = float(old.read(old.left, std::max(1., age * ratio)));
        right[right.size() - age] = float(old.read(old.right, std::max(1., age * ratio)));
      }
    }
  }
  void run(Block& L, Block& R, int n, double sr, bool echo, bool ping, double first, double second,
           double third, double mix, bool moving) {
    double A = echo ? clamp(first, 1, 1000) : clamp(first, 0, 10);
    double B = echo ? clamp(second, 0, .84) : clamp(second, 0, 10);
    double C = echo ? 1 - std::exp(-Tau * clamp(third, 200, std::min(20000., sr * .475)) / sr) : clamp(third);
    double W = clamp(mix);
    if (!ready) {
      a = A;
      b = B;
      c = C;
      wet = W;
      ready = true;
    }
    const double ms = sr * .001, da = (A - a) / n, db = (B - b) / n, dc = (C - c) / n, dw = (W - wet) / n;
    const double slew = 1 - std::exp(-1 / (sr * .018));
    int horizon = echo && !moving ? int(std::ceil(std::max(a, A) * ms)) + 2 : int(left.size());
    if (echo && !moving && remaining > 0 && A > target)
      remaining = std::max(remaining, horizon);
    target = A;
    for (int i = 0; i < n; i++) {
      a += echo ? (A - a) * slew : da;
      b += db;
      c += dc;
      wet += dw;
      double l = read(left, ms * (echo ? a : 12 + b * sine(phase)));
      double r = read(right, ms * (echo ? a : 12 + b * sine(phase + c)));
      double x = L[i], y = R[i];
      if (echo) {
        loL += c * (l - loL);
        loR += c * (r - loR);
        if (ping) {
          x = (x + y) * .5 + loR * b;
          y = loL * b;
        } else {
          x += loL * b;
          y += loR * b;
        }
      } else
        phase = wrap(phase + a / sr);
      left[pos] = float(clamp(x, -128, 128));
      right[pos] = float(clamp(y, -128, 128));
      if (++pos == int(left.size()))
        pos = 0;
      if (std::abs(x) > 1e-5 || std::abs(y) > 1e-5)
        remaining = horizon;
      else if (remaining > 0)
        --remaining;
      L[i] = float(L[i] + wet * (l - L[i]));
      R[i] = float(R[i] + wet * (r - R[i]));
    }
    if (!echo)
      a = A;
    b = B;
    c = C;
    wet = W;
  }
};
} // namespace partia
