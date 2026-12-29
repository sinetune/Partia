#pragma once
#include <windows.h>
#include <clap/clap.h>
#include "pluginterfaces/base/ipluginbase.h"
#include "pluginterfaces/vst/ivstaudioprocessor.h"
#include "pluginterfaces/vst/ivsteditcontroller.h"
#include "pluginterfaces/gui/iplugview.h"
#include "public.sdk/source/common/memorystream.h"
#include "public.sdk/source/vst/hosting/hostclasses.h"
#include "public.sdk/source/vst/hosting/eventlist.h"
#include "public.sdk/source/vst/hosting/parameterchanges.h"
#include <stdexcept>
#include <string>
#include <vector>
#include <array>
#include <memory>
#include <iostream>
#include <fstream>
#include <filesystem>
#include <span>
#include <cstring>
#include <atomic>

namespace test {
inline void require(bool condition, const char* text) {
  if (!condition)
    throw std::runtime_error(text);
}
using State = std::vector<uint8_t>;
struct Change {
  enum Type { On, Off, Param, Midi, Ctrl } type;
  int id;
  double value;
  int frame = 0;
  int tag = -1;
};
struct Host {
  const int maxBlock = 2048;
  std::array<float, 2048> L{}, R{};
  float* channels[2] = {L.data(), R.data()};
  double sr;
  bool clocked = false;
  explicit Host(double rate) : sr(rate) {}
  virtual ~Host() = default;
  virtual void start() = 0;
  virtual void stop() = 0;
  virtual void process(std::span<const Change>, int) = 0;
  void block(std::initializer_list<Change> changes = {}, int n = 128) {
    process({changes.begin(), changes.size()}, n);
  }
  virtual State save() = 0;
  virtual bool load(State&) = 0;
  virtual bool attach(HWND) = 0;
  virtual void close() = 0;
  virtual void resize(int, int) = 0;
  virtual void poll() = 0;
  virtual double param(int i) = 0;
  virtual int edits() = 0;
};
struct Library {
  HMODULE module = nullptr;
  const clap_plugin_entry_t* entry = nullptr;
  Steinberg::IPluginFactory* factory = nullptr;
  bool clap;
  using Init = bool (*)();
  Library(bool isClap) : clap(isClap) {
    const char* path = clap ? "package/Partia.clap" : "package/Partia.vst3/Contents/x86_64-win/Partia.vst3";
    // In comparisons the host executable and the selected build can live
    // in different trees. Never let the DLL search order choose the build.
    auto selected = std::filesystem::absolute(path);
    module = LoadLibraryW(selected.c_str());
    require(module, "LoadLibrary");
    std::array<wchar_t, 32768> loaded{};
    auto len = GetModuleFileNameW(module, loaded.data(), DWORD(loaded.size()));
    require(len && len < loaded.size() && std::filesystem::equivalent(selected, loaded.data()),
            "unexpected plugin binary");
    if (clap) {
      entry = (const clap_plugin_entry_t*)GetProcAddress(module, "clap_entry");
      require(entry && entry->init(path), "clap_entry");
    } else {
      auto init = reinterpret_cast<Init>(GetProcAddress(module, "InitDll"));
      auto get =
          reinterpret_cast<Steinberg::IPluginFactory* (*)()>(GetProcAddress(module, "GetPluginFactory"));
      require(init && get && init(), "VST3 entry");
      factory = get();
      require(factory && factory->countClasses() > 0, "VST3 factory");
    }
  }
  ~Library() {
    if (clap)
      entry->deinit();
    else {
      factory->release();
      reinterpret_cast<Init>(GetProcAddress(module, "ExitDll"))();
    }
    FreeLibrary(module);
  }
};
class Clap final : public Host {
  const clap_plugin_t* p = nullptr;
  const clap_plugin_params_t* params = nullptr;
  const clap_plugin_state_t* state = nullptr;
  const clap_plugin_gui_t* gui = nullptr;
  bool running = false, visible = false;
  unsigned changed = 0;
  std::atomic<bool> callback = false;
  clap_host_t app{CLAP_VERSION,
                  this,
                  "Partia Test Host",
                  "Partia",
                  "https://localhost",
                  "1.0",
                  [](const clap_host_t*, const char*) -> const void* { return nullptr; },
                  [](const clap_host_t*) {},
                  [](const clap_host_t*) {},
                  [](const clap_host_t* h) { static_cast<Clap*>(h->host_data)->callback = true; }};
  union Item {
    clap_event_header_t h;
    clap_event_note_t note;
    clap_event_param_value_t value;
    clap_event_midi_t midi;
  };
  std::array<Item, 512> items{};
  uint32_t eventCount = 0;
  clap_input_events_t input{
      this, [](const clap_input_events_t* in) { return static_cast<Clap*>(in->ctx)->eventCount; },
      [](const clap_input_events_t* in, uint32_t i) -> const clap_event_header_t* {
        return &static_cast<Clap*>(in->ctx)->items[i].h;
      }};
  clap_output_events_t output{this, [](const clap_output_events_t* out, const clap_event_header_t* h) {
                                auto& host = *static_cast<Clap*>(out->ctx);
                                if (h->type == CLAP_EVENT_PARAM_VALUE)
                                  ++host.changed;
                                if (h->type == CLAP_EVENT_NOTE_END)
                                  host.ended.push_back(
                                      reinterpret_cast<const clap_event_note_t*>(h)->note_id);
                                return true;
                              }};

public:
  std::vector<int> ended;
  Clap(Library& lib, double rate) : Host(rate) {
    auto* factory = (const clap_plugin_factory_t*)lib.entry->get_factory(CLAP_PLUGIN_FACTORY_ID);
    require(factory && factory->get_plugin_count(factory) == 1, "CLAP factory");
    p = factory->create_plugin(factory, &app, "org.partia.synth");
    require(p && p->init(p), "CLAP init");
    params = (const clap_plugin_params_t*)p->get_extension(p, CLAP_EXT_PARAMS);
    state = (const clap_plugin_state_t*)p->get_extension(p, CLAP_EXT_STATE);
    gui = (const clap_plugin_gui_t*)p->get_extension(p, CLAP_EXT_GUI);
    require(gui && state && params && params->count(p) == 6, "CLAP extensions");
  }
  ~Clap() override {
    close();
    stop();
    p->destroy(p);
  }
  void start() override {
    require(p->activate(p, sr, 1, maxBlock) && p->start_processing(p), "CLAP activate");
    running = true;
  }
  void stop() override {
    if (running) {
      p->stop_processing(p);
      p->deactivate(p);
      running = false;
    }
  }
  void poll() override {
    if (callback.exchange(false))
      p->on_main_thread(p);
  }
  double param(int i) override {
    double v = 0;
    require(params->get_value(p, 1001 + i, &v), "CLAP parameter");
    return v;
  }
  int edits() override { return int(changed); }
  void preset(int i) {
    const auto* ext = (const clap_plugin_preset_load_t*)p->get_extension(p, CLAP_EXT_PRESET_LOAD);
    require(ext && ext->from_location(p, CLAP_PRESET_DISCOVERY_LOCATION_PLUGIN, nullptr,
                                      std::to_string(i).c_str()),
            "CLAP preset");
  }
  void process(std::span<const Change> updates, int n) override {
    eventCount = 0;
    for (auto& e : updates) {
      Item& it = items.at(eventCount++);
      it = {};
      if (e.type == Change::Param) {
        auto& a = it.value;
        a.header.size = sizeof(a);
        a.header.type = CLAP_EVENT_PARAM_VALUE;
        a.param_id = e.id + 1001;
        a.value = e.value;
        a.note_id = a.port_index = a.channel = a.key = -1;
      } else if (e.type == Change::Midi || e.type == Change::Ctrl) {
        auto& a = it.midi;
        a.header.size = sizeof(a);
        a.header.type = CLAP_EVENT_MIDI;
        a.data[0] = e.type == Change::Ctrl ? 176 : e.value ? 144 : 128;
        a.data[1] = e.id;
        a.data[2] = int(e.value);
      } else {
        auto& a = it.note;
        a.header.size = sizeof(a);
        a.header.type = e.type == Change::On ? CLAP_EVENT_NOTE_ON : CLAP_EVENT_NOTE_OFF;
        a.key = int16_t(e.id);
        a.channel = 0;
        a.port_index = 0;
        a.velocity = e.value;
        a.note_id = e.tag;
      }
      it.h.time = e.frame;
    }
    clap_process_t data{};
    clap_audio_buffer_t bus{};
    bus.data32 = channels;
    bus.channel_count = 2;
    data.audio_outputs = &bus;
    data.audio_outputs_count = 1;
    data.in_events = &input;
    data.out_events = &output;
    data.frames_count = n;
    data.steady_time = -1;
    require(p->process(p, &data) != CLAP_PROCESS_ERROR, "CLAP process");
  }
  State save() override {
    State bytes;
    clap_ostream_t out{&bytes, [](const clap_ostream_t* s, const void* p, uint64_t n) -> int64_t {
                         auto& data = *static_cast<State*>(s->ctx);
                         data.insert(data.end(), (const uint8_t*)p, (const uint8_t*)p + n);
                         return n;
                       }};
    require(state->save(p, &out), "CLAP save");
    return bytes;
  }
  bool load(State& data) override {
    std::span<const uint8_t> buf(data);
    clap_istream_t in{&buf, [](const clap_istream_t* s, void* p, uint64_t n) -> int64_t {
                        auto& a = *static_cast<std::span<const uint8_t>*>(s->ctx);
                        size_t k = std::min(a.size(), size_t(n));
                        if (k)
                          std::memcpy(p, a.data(), k);
                        a = a.subspan(k);
                        return k;
                      }};
    return state->load(p, &in);
  }
  bool attach(HWND parent) override {
    clap_window_t w{};
    w.api = CLAP_WINDOW_API_WIN32;
    w.win32 = parent;
    require(gui->create(p, w.api, false), "CLAP create editor");
    visible = true;
    return gui->set_parent(p, &w) && gui->show(p);
  }
  void resize(int w, int h) override { require(gui->set_size(p, w, h), "CLAP resize"); }
  void close() override {
    if (visible) {
      gui->hide(p);
      gui->destroy(p);
      visible = false;
    }
  }
};
namespace S = Steinberg;
namespace V = Steinberg::Vst;
struct Handler : V::IComponentHandler {
  int changed = 0;
  bool notify = false;
  S::tresult PLUGIN_API queryInterface(const S::TUID iid, void** obj) override {
    if (S::FUnknownPrivate::iidEqual(iid, V::IComponentHandler::iid) ||
        S::FUnknownPrivate::iidEqual(iid, S::FUnknown::iid)) {
      *obj = this;
      return S::kResultOk;
    }
    *obj = nullptr;
    return S::kNoInterface;
  }
  S::uint32 PLUGIN_API addRef() override { return 2; }
  S::uint32 PLUGIN_API release() override { return 1; }
  S::tresult PLUGIN_API beginEdit(V::ParamID) override { return S::kResultOk; }
  S::tresult PLUGIN_API performEdit(V::ParamID, V::ParamValue) override {
    changed++;
    return S::kResultOk;
  }
  S::tresult PLUGIN_API endEdit(V::ParamID) override { return S::kResultOk; }
  S::tresult PLUGIN_API restartComponent(S::int32) override {
    notify = true;
    return S::kResultOk;
  }
};

class Vst final : public Host {
  V::HostApplication app;
  Handler handler;
  V::IComponent* component = nullptr;
  V::IAudioProcessor* processor = nullptr;
  V::IEditController* control = nullptr;
  S::IPlugView* view = nullptr;
  V::EventList events{512};
  V::ParameterChanges changes{8}, outputChanges{8};
  bool running = false;

public:
  Vst(Library& lib, double rate) : Host(rate) {
    S::PClassInfo desc{};
    require(lib.factory->getClassInfo(0, &desc) == S::kResultOk, "VST3 class");
    require(lib.factory->createInstance(desc.cid, V::IComponent::iid, (void**)&component) == S::kResultOk &&
                component,
            "VST3 create");
    require(component->initialize(&app) == S::kResultOk, "VST3 init");
    require(component->queryInterface(V::IAudioProcessor::iid, (void**)&processor) == S::kResultOk,
            "VST3 processor");
    require(component->queryInterface(V::IEditController::iid, (void**)&control) == S::kResultOk,
            "VST3 controller");
    control->setComponentHandler(&handler);
    require(control->getParameterCount() >= 6, "VST3 controls");
  }
  ~Vst() override {
    close();
    stop();
    control->setComponentHandler(nullptr);
    control->release();
    processor->release();
    component->terminate();
    component->release();
  }
  void start() override {
    V::ProcessSetup setup{V::kRealtime, V::kSample32, maxBlock, sr};
    require(processor->setupProcessing(setup) == S::kResultOk, "VST3 setup");
    component->activateBus(V::kEvent, V::kInput, 0, true);
    component->activateBus(V::kAudio, V::kOutput, 0, true);
    require(component->setActive(true) == S::kResultOk, "VST3 activate");
    require(processor->setProcessing(true) == S::kResultOk, "VST3 processing");
    running = true;
  }
  void stop() override {
    if (running) {
      processor->setProcessing(false);
      component->setActive(false);
      running = false;
    }
  }
  void poll() override {}
  double param(int i) override {
    return control->normalizedParamToPlain(1001 + i, control->getParamNormalized(1001 + i));
  }
  int edits() override { return handler.changed; }
  void process(std::span<const Change> updates, int n) override {
    changes.clearQueue();
    outputChanges.clearQueue();
    events.clear();
    for (const auto& e : updates) {
      if (e.type == Change::Param) {
        int k = 0;
        auto id = V::ParamID(1001 + e.id);
        auto* queue = changes.addParameterData(id, k);
        // The clocked test uses only Morph, whose range is already [0, 1].
        // Keep IEditController calls on the main thread.
        if (clocked)
          require(e.id == 0, "unexpected automation");
        auto normalized = clocked ? e.value : control->plainParamToNormalized(id, e.value);
        if (!clocked)
          control->setParamNormalized(id, normalized);
        require(queue && queue->addPoint(e.frame, normalized, k) == S::kResultOk, "VST3 queue");
      } else {
        V::Event ev{};
        ev.sampleOffset = e.frame;
        ev.busIndex = 0;
        if (e.type == Change::On) {
          ev.type = V::Event::kNoteOnEvent;
          ev.noteOn.pitch = e.id;
          ev.noteOn.noteId = e.tag;
          ev.noteOn.velocity = float(e.value);
        } else {
          ev.type = V::Event::kNoteOffEvent;
          ev.noteOff.pitch = e.id;
          ev.noteOff.noteId = e.tag;
        }
        require(events.addEvent(ev) == S::kResultOk, "VST3 note");
      }
    }
    V::ProcessData data{};
    V::AudioBusBuffers bus{};
    bus.numChannels = 2;
    bus.channelBuffers32 = channels;
    data.processMode = V::kRealtime;
    data.symbolicSampleSize = V::kSample32;
    data.numSamples = n;
    data.numOutputs = 1;
    data.outputs = &bus;
    data.inputEvents = &events;
    data.inputParameterChanges = &changes;
    data.outputParameterChanges = &outputChanges;
    require(processor->process(data) == S::kResultOk, "VST3 process");
  }
  State save() override {
    S::MemoryStream stream;
    require(component->getState(&stream) == S::kResultOk && stream.getSize() > 0, "VST3 save");
    auto* ptr = (uint8_t*)stream.getData();
    return {ptr, ptr + stream.getSize()};
  }
  bool load(State& bytes) override {
    S::MemoryStream s(bytes.data(), bytes.size());
    return component->setState(&s) == S::kResultOk;
  }
  bool attach(HWND parent) override {
    view = control->createView(V::ViewType::kEditor);
    return view && view->attached(parent, S::kPlatformTypeHWND) == S::kResultOk;
  }
  void resize(int w, int h) override {
    S::ViewRect r{0, 0, w, h};
    require(view->onSize(&r) == S::kResultOk, "VST resize");
  }
  void close() override {
    if (view) {
      view->removed();
      view->release();
      view = nullptr;
    }
  }
};
inline std::unique_ptr<Host> create(Library& lib, double rate) {
  if (lib.clap)
    return std::make_unique<Clap>(lib, rate);
  return std::make_unique<Vst>(lib, rate);
}
} // namespace test
