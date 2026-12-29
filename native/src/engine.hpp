#pragma once
#include "model.hpp"

namespace partia {
struct Meter {
  struct RandomStep { uint32_t seed = 0; int unit = -1; double cycle = 0; };
  std::array<RandomStep, MaxLayers> randomSteps{};
  RandomStep randomMaster;
  int notes = 0, held = 0, note = -1, oscillators = 0;
  double position = 0, amount = 0, levelL = 0, levelR = 0, load = 0;
  bool hot = false;
  std::array<float, MaxLayers> levels{};
  std::array<bool, 128> keysDown{};
  std::array<float, 2048 * 3> visual{};
  std::array<float, 256> probe{};
  std::array<float, 5> settings{};
  std::array<float, 2048> scope{};
  uint64_t generation = 0;
  int group = -1, unit = -1;
};
struct Voice;
struct EndSink {
  void* context = nullptr;
  void (*push)(void*, int, int, int, uint32_t) = nullptr;
  uint32_t offset = 0;
  void send(int ch, int key, int id, int frames = 0) const {
    if (push)
      push(context, ch, key, id, offset + frames);
  }
};
class Engine {
public:
  Plan plan;
  double sampleRate;
  Params params;
  EndSink ends;
  double clock = 0, volume = 0;
  uint32_t serial = 0, lfoSession = 0, lfoSerial = 0;
  std::array<double, 16> bends{};
  std::array<bool, 16> pedal{};
  bool hot = false;
  double peakL = 0, peakR = 0;
  explicit Engine(Plan, double sr);
  ~Engine();
  Engine(const Engine&) = delete;
  Engine& operator=(const Engine&) = delete;
  void adopt(Engine&);
  void reset();
  bool noteOn(int channel, int key, int id, double velocity, bool notify = false);
  void noteOff(int channel, int key, int id, bool choke = false, bool midiFIFO = false);
  void sustain(int channel, bool down);
  void parameter(int index, double value);
  void process(float* left, float* right, int frames, bool preMaster = false);
  void observe(Meter&, int layer, int unit) const;
  size_t count() const;
  size_t capacity() const { return pool.size(); }

private:
  std::vector<std::unique_ptr<Voice>> pool;
  Block scratchL{}, scratchR{};
  std::array<double, 129> fir{}, historyL{}, historyR{};
  int write = 0;
  Voice& acquire();
};
} // namespace partia
