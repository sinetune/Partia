#include "engine.hpp"
#include "graph.hpp"
#include "factory.hpp"
#include <fstream>
#include <iostream>
using namespace partia;
int main() {
  try {
    int bad = 0;
    for (size_t i = 0; i < std::size(factoryNames); ++i) {
      std::ifstream f("factory" + std::to_string(i) + ".bin", std::ios::binary);
      Bytes bytes(std::istreambuf_iterator<char>(f), {});
      Json doc = unpackState(bytes);
      auto p = readPlan(doc);
      Engine e(std::move(p), 48000);
      std::ifstream ref("oracle" + std::to_string(i) + ".pcm", std::ios::binary | std::ios::ate);
      if (!ref)
        return 2;
      size_t samples = size_t(ref.tellg()) / sizeof(float) / 2;
      Floats oracle(samples * 2);
      ref.seekg(0);
      ref.read((char*)oracle.data(), oracle.size() * 4);
      e.noteOn(0, e.plan.ref, 1, .86);
      Block L{}, R{};
      double peak = 0, err = 0, total = 0;
      int mismatch = 0;
      for (size_t start = 0; start < samples; start += Q) {
        if (start >= 22560 && start - Q < 22560)
          e.noteOff(0, e.plan.ref, 1);
        e.process(L.data(), R.data(), Q);
        for (size_t k = 0; k < Q && start + k < samples; ++k) {
          size_t t = start + k;
          double fade = std::min(1., (samples - 1 - t) / 576.);
          for (int ch = 0; ch < 2; ch++) {
            double a = float((ch ? R[k] : L[k]) * fade), b = oracle[ch * samples + t];
            check(std::isfinite(a), "Nonfinite audio");
            double d = std::abs(a - b);
            peak = std::max(peak, std::abs(a));
            if (d > err) {
              err = d;
              mismatch = int(t);
            }
            total += d * d;
          }
        }
      }
      std::cout << e.plan.name << " samples " << samples << " peak " << peak << " maxerr " << err << " at "
                << mismatch << " rms " << std::sqrt(total / (2 * samples)) << std::endl;
      if (err > 1e-5 || peak < .001)
        bad++;
    }
    return bad;
  } catch (const std::exception& e) {
    std::cerr << e.what() << std::endl;
    return 1;
  }
}
