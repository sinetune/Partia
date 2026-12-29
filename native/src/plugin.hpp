#pragma once
#include "engine.hpp"
#include "graph.hpp"
#include <clap/clap.h>
#include <atomic>

namespace partia {
using Plugin = clap_plugin_t;
using Host = clap_host_t;
constexpr clap_id paramBase = 1001;
constexpr const char* pluginID = "org.partia.synth";
std::span<const uint8_t> resource(int id);
extern const clap_plugin_descriptor_t descriptor;
extern const clap_plugin_gui_t gui;
struct Instance;

struct Editor {
  struct Window;
  std::unique_ptr<Window> window;
  Instance& plugin;
  int width = 1220, height = 780;
  double scale = 1;
  bool created = false;
  explicit Editor(Instance&);
  ~Editor();
  bool attach(void* parent);
  void resize();
  bool show(bool visible);
  void close();
  void reload();
};

// Wait-free single producer/single consumer queues. Move the read index only
// after processing the item so neither thread sees a half-written frame.
template <typename T, size_t N> struct Queue {
  std::array<T, N> slots{};
  std::atomic<size_t> read{0}, write{0};
  bool push(const T& value) {
    auto w = write.load(std::memory_order_relaxed);
    if ((w + 1) % N == read.load(std::memory_order_acquire))
      return false;
    slots[w] = value;
    write.store((w + 1) % N, std::memory_order_release);
    return true;
  }
  bool pop(T& value) {
    auto r = read.load(std::memory_order_relaxed);
    if (r == write.load(std::memory_order_acquire))
      return false;
    value = slots[r];
    read.store((r + 1) % N, std::memory_order_release);
    return true;
  }
};
struct Event {
  enum Type { On, Off, Kill, Bend, StopPreview, ReleaseUI } type;
  int id = 0, note = 0;
  double value = 0;
};
struct Runtime {
  Engine engine;
  Runtime* next = nullptr;
  bool preserve = false;
  uint64_t generation = 0;
  Runtime(Plan&& p, double sr) : engine(std::move(p), sr) {}
};
struct Preview {
  Floats left, right;
  double cursor = 0, hz = 48000, level = 1;
  Preview* next = nullptr;
};

template <class T> struct Transfer {
  // Non-audio side publishes fully constructed objects. The audio side only
  // swaps pointers and defers reclamation to the owning main thread.
  std::atomic<T*> pending{nullptr}, retired{nullptr};
  void publish(T* item) {
    delete pending.exchange(item);
    collect();
  }
  T* take() { return pending.exchange(nullptr); }
  void retire(T* p) {
    if (!p)
      return;
    p->next = retired.load();
    while (!retired.compare_exchange_weak(p->next, p)) {
    }
  }
  void collect() {
    T* head = retired.exchange(nullptr);
    while (head) {
      auto* n = head->next;
      delete head;
      head = n;
    }
  }
  ~Transfer() {
    delete take();
    collect();
  }
};

struct Instance {
  Plugin api{};
  const Host* host;
  const clap_host_params_t* hostParams = nullptr;
  const clap_host_state_t* hostState = nullptr;
  Editor editor;
  Json state;
  std::shared_ptr<const Bank> bank;
  WaveCache tables;
  double sampleRate = 48000;
  bool active = false;
  uint64_t generation = 0;
  std::atomic<bool> observing{false};
  std::atomic<int> probe{-1}, rejected{-1};
  std::atomic<unsigned> changed{0};
  std::array<std::atomic<double>, ParamCount> controls{};
  std::atomic<uint32_t> tail{0};
  Transfer<Runtime> runtimes;
  Transfer<Preview> previews;
  Queue<Event, 1024> events;
  Queue<Meter, 4> levels;
  Runtime* current = nullptr;
  Runtime* previous = nullptr;
  Preview* preview = nullptr;
  int fade = 0, fadeLen = 0;
  size_t scopeAt = 0;
  int meterFrames = 0;
  double cpuSeconds = 0;
  Meter meter;
  std::array<float, 2048> scope{};
  std::atomic<bool> previewEnded{false};
  std::atomic<bool> emergency{false};
  std::atomic<bool> silent{false};
  int previewGuard = 0;
  explicit Instance(const Host*);
  ~Instance();
  bool init();
  void deactivate();
  bool activate(double sr);
  void change(Json data, bool keep, bool fromUI);
  void loadFactory(int i, bool notify);
  Json document(bool editorOnly=false) const;
  void request(const Event& e);
  void uiParameters(const Json&);
  void begin(const EndSink&);
  void panic();
  void event(const clap_event_header_t*);
  void flush(const clap_input_events_t*, const clap_output_events_t*);
  void emit(const clap_output_events_t*);
  void render(float*, float*, int frames);
  clap_process_status process(const clap_process_t&);
  void handle(const std::string& message);
  static Instance& get(const Plugin* p) { return *static_cast<Instance*>(p->plugin_data); }
};
inline Instance& self(const Plugin* p) {
  return Instance::get(p);
}
const void* extension(const Plugin*, const char*);
} // namespace partia
