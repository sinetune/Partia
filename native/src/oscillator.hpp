#pragma once
#include "model.hpp"
#include <immintrin.h>

namespace partia {
// All supported x64 processors have SSE2. Preserve double intermediates and
// the existing per-partial float rounding of the stereo mix.
inline void accumulate4(float* dest, __m128d a, __m128d b, __m128d pan) {
  auto prev = _mm_loadu_ps(dest);
  auto lo = _mm_add_pd(_mm_cvtps_pd(prev), _mm_mul_pd(a, pan));
  auto hi = _mm_add_pd(_mm_cvtps_pd(_mm_movehl_ps(prev, prev)), _mm_mul_pd(b, pan));
  _mm_storeu_ps(dest, _mm_movelh_ps(_mm_cvtpd_ps(lo), _mm_cvtpd_ps(hi)));
}
// s(t+4) = 2 cos(4w) s(t) - s(t-4). Four independent sequences remove the
// sample-to-sample dependency without skipping a partial. Start each block
// from the scalar oscillator's two exact seeds to bound roundoff.
inline void addSteadySSE2(Block& L, Block& R, int n, double x, double y, double m,
                          double amp, double delta, double left, double right) {
  double prev2 = m*x - y, prev3 = m*prev2 - x, prev4 = m*prev3 - prev2;
  double next = m*y - x, next2 = m*next - y, next3 = m*next2 - next;
  double twice = m*m - 2;
  const auto stride = _mm_set1_pd(twice*twice - 2);
  const auto gl = _mm_set1_pd(left), gr = _mm_set1_pd(right);
  const auto step = _mm_set1_pd(4*delta);
  auto p = _mm_setr_pd(prev4, prev3), q = _mm_setr_pd(prev2, x);
  auto a = _mm_setr_pd(y, next), b = _mm_setr_pd(next2, next3);
  auto va = _mm_setr_pd(amp, amp + delta), vb = _mm_add_pd(va, _mm_set1_pd(2*delta));
  for (int i = 0; i < n; i += 4) {
    auto lo = _mm_mul_pd(a, va), hi = _mm_mul_pd(b, vb);
    auto c = _mm_sub_pd(_mm_mul_pd(stride, a), p);
    auto d = _mm_sub_pd(_mm_mul_pd(stride, b), q);
    p = a; q = b; a = c; b = d;
    va = _mm_add_pd(va, step);
    vb = _mm_add_pd(vb, step);
    accumulate4(L.data()+i, lo, hi, gl);
    accumulate4(R.data()+i, lo, hi, gr);
  }
}
#if defined(__clang__) || defined(__GNUC__)
// Select once at module load. No AVX requirement on older x64 hosts. Two
// independent groups of four keep the recurrence's dependency chains short.
__attribute__((target("avx")))
inline void addSteadyAVX(Block& L, Block& R, int n, double x, double y, double m,
                         double amp, double delta, double left, double right) {
  double next = m*y - x, next2 = m*next - y, next3 = m*next2 - next;
  double prev2 = m*x - y, prev3 = m*prev2 - x, prev4 = m*prev3 - prev2;
  double twice = m*m - 2, four = twice*twice - 2;
  auto p = _mm256_setr_pd(prev4, prev3, prev2, x);
  auto a = _mm256_setr_pd(y, next, next2, next3);
  auto b = _mm256_sub_pd(_mm256_mul_pd(_mm256_set1_pd(four), a), p);
  auto q = p;
  p = _mm256_sub_pd(_mm256_mul_pd(_mm256_set1_pd(four), p), a);
  const auto stride = _mm256_set1_pd(four*four - 2);
  const auto gl = _mm256_set1_pd(left), gr = _mm256_set1_pd(right);
  const auto step = _mm256_set1_pd(8*delta);
  auto va = _mm256_setr_pd(amp, amp+delta, amp+2*delta, amp+3*delta);
  auto vb = _mm256_add_pd(va, _mm256_set1_pd(4*delta));
  for (int i = 0; i < n; i += 8) {
    auto lo = _mm256_mul_pd(a, va), hi = _mm256_mul_pd(b, vb);
    auto c = _mm256_sub_pd(_mm256_mul_pd(stride, a), p);
    auto d = _mm256_sub_pd(_mm256_mul_pd(stride, b), q);
    p = a; q = b; a = c; b = d;
    va = _mm256_add_pd(va, step);
    vb = _mm256_add_pd(vb, step);
    for (int side = 0; side < 2; ++side) {
      float* dest = (side ? R : L).data() + i;
      auto pan = side ? gr : gl;
      auto first = _mm256_add_pd(_mm256_cvtps_pd(_mm_loadu_ps(dest)), _mm256_mul_pd(lo, pan));
      auto second = _mm256_add_pd(_mm256_cvtps_pd(_mm_loadu_ps(dest+4)), _mm256_mul_pd(hi, pan));
      _mm_storeu_ps(dest, _mm256_cvtpd_ps(first));
      _mm_storeu_ps(dest+4, _mm256_cvtpd_ps(second));
    }
  }
}
inline const bool hasAVX = __builtin_cpu_supports("avx");
#endif
inline void addSteady(Block& L, Block& R, int n, double x, double y, double m,
                      double amp, double delta, double left, double right) {
#if defined(__clang__) || defined(__GNUC__)
  if (hasAVX && !(n & 7))
    return addSteadyAVX(L, R, n, x, y, m, amp, delta, left, right);
#endif
  addSteadySSE2(L, R, n, x, y, m, amp, delta, left, right);
}
} // namespace partia
