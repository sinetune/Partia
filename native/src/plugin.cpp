#include "plugin.hpp"
#include "factory.hpp"
#include <windows.h>
#include <chrono>
#include <cstdio>
#include <cstdlib>

extern "C" IMAGE_DOS_HEADER __ImageBase;
namespace partia {
std::span<const uint8_t> resource(int id) {
  auto mod = reinterpret_cast<HMODULE>(&__ImageBase);
  auto handle = FindResourceW(mod, MAKEINTRESOURCEW(id), RT_RCDATA);
  if (!handle)
    throw std::runtime_error("Missing Partia resource");
  auto ptr = LockResource(LoadResource(mod, handle));
  check(ptr != nullptr, "Cannot load Partia resource");
  return {static_cast<const uint8_t*>(ptr), SizeofResource(mod, handle)};
}
static const char* features[] = {CLAP_PLUGIN_FEATURE_INSTRUMENT, CLAP_PLUGIN_FEATURE_SYNTHESIZER,
                                 CLAP_PLUGIN_FEATURE_STEREO, nullptr};
const clap_plugin_descriptor_t descriptor{
    CLAP_VERSION, pluginID, "Partia",
    "Partia",     "",       "",
    "",           "0.12.0", "Modular additive and resynthesis instrument",
    features};
Instance::Instance(const Host* h) : host(h), editor(*this) {
  api = {&descriptor,
         this,
         [](const Plugin* p) {
           try {
             return self(p).init();
           } catch (...) {
             return false;
           }
         },
         [](const Plugin* p) { delete &self(p); },
         [](const Plugin* p, double sr, uint32_t, uint32_t) {
           try {
             return self(p).activate(sr);
           } catch (...) {
             return false;
           }
         },
         [](const Plugin* p) { self(p).deactivate(); },
         [](const Plugin* p) { return self(p).active; },
         [](const Plugin*) {},
         [](const Plugin* p) { self(p).panic(); },
         [](const Plugin* p, const clap_process_t* data) -> clap_process_status {
           try {
             return self(p).process(*data);
           } catch (...) {
             return CLAP_PROCESS_ERROR;
           }
         },
         extension,
         [](const Plugin* p) {
           self(p).runtimes.collect();
           self(p).previews.collect();
         }};
  for (int i = 0; i < ParamCount; i++)
    controls[i] = initial[i];
}
Instance::~Instance() {
  editor.close();
  deactivate();
}
bool Instance::init() {
  if (host && host->get_extension) {
    hostParams = static_cast<const clap_host_params_t*>(host->get_extension(host, CLAP_EXT_PARAMS));
    hostState = static_cast<const clap_host_state_t*>(host->get_extension(host, CLAP_EXT_STATE));
  }
  loadFactory(0, false);
  return true;
}
void Instance::deactivate() {
  active = false;
  delete current;
  current = nullptr;
  delete previous;
  previous = nullptr;
  delete preview;
  preview = nullptr;
  runtimes.publish(nullptr);
  previews.publish(nullptr);
  fade = 0;
}
bool Instance::activate(double rate) {
  if (!std::isfinite(rate) || rate < 1000 || rate > 1536000)
    return false;
  deactivate();
  sampleRate = rate;
  auto next = std::make_unique<Runtime>(readPlan(state, bank), sampleRate);
  next->generation = generation;
  for (int i = 0; i < ParamCount; i++)
    next->engine.params[i] = controls[i];
  tail =
      next->engine.plan.hasTail ? INT32_MAX : uint32_t(std::ceil((next->engine.plan.release + .03) * rate));
  current = next.release();
  active = true;
  panic();
  return true;
}
void Instance::loadFactory(int i, bool notify) {
  check(i >= 0 && i < int(std::size(factoryNames)), "Factory index");
  change(unpackState(resource(200 + i)), false, false);
  if (notify) {
    if (hostState && hostState->mark_dirty)
      hostState->mark_dirty(host);
    editor.reload();
  }
}
Json Instance::document(bool editorOnly) const {
  // WebView only needs editable sources. Host state includes the complete
  // prepared banks and can play without running an editor or compiler.
  auto copy = editorOnly ? Json{{"factory", state.at("factory")},
                                {"patch", state.at("patch")},
                                {"material", state.at("material")}}
                         : state;
  for (int i = 0; i < ParamCount; i++)
    copy["patch"][keys[i]] = controls[i].load();
  return copy;
}
void Instance::change(Json data, bool keep, bool fromUI) {
  bool has = data.contains("material");
  auto material = has ? decodeBank(data.at("material")) : bank;
  auto plan = readPlan(data, material, fromUI ? &tables : nullptr);
  WaveCache incoming;
  if (fromUI) {
    std::map<int, const Json*> encoded;
    for (const auto& l : state.at("layers"))
      for (const auto& step : l.at("steps"))
        if (step.contains("waveBank")) {
          const auto& w = step.at("waveBank");
          if (w.contains("id"))
            encoded[w.at("id").get<int>()] = &w.at("data");
        }
    // Expand an editor-only reference before publishing or saving the graph.
    for (size_t i = 0; i < plan.layers.size(); i++) {
      const auto& l = plan.layers[i];
      for (size_t j = 0; j < l.steps.size(); j++) {
        const auto& w = l.steps[j].wave;
        if (!w || !w->id)
          continue;
        auto& v = data.at("layers").at(i).at("steps").at(j).at("waveBank");
        if (!v.contains("data"))
          v["data"] = *encoded.at(w->id);
        incoming[w->id] = w->data;
      }
    }
  }
  auto values = plan.params;
  uint32_t newTail = plan.hasTail ? INT32_MAX : uint32_t(std::ceil((plan.release + .03) * sampleRate));
  std::unique_ptr<Runtime> next;
  if (active) {
    next = std::make_unique<Runtime>(std::move(plan), sampleRate);
    next->generation = generation + 1;
    next->preserve = keep;
  }
  if (!has)
    data["material"] = std::move(state["material"]);
  state = std::move(data);
  tables = std::move(incoming);
  bank = std::move(material);
  ++generation;
  tail = newTail;
  unsigned mask = 0;
  for (int i = 0; i < ParamCount; i++)
    if (controls[i].exchange(values[i]) != values[i])
      mask |= 1u << i;
  if (next)
    runtimes.publish(next.release());
  if (fromUI) {
    changed.fetch_or(mask);
    if (hostState && hostState->mark_dirty)
      hostState->mark_dirty(host);
    if (mask && hostParams && hostParams->request_flush)
      hostParams->request_flush(host);
  } else if (generation > 1 && hostParams && hostParams->rescan)
    hostParams->rescan(host, CLAP_PARAM_RESCAN_VALUES);
}
void Instance::request(const Event& ev) {
  if (!events.push(ev))
    emergency = true;
  if (host && host->request_process)
    host->request_process(host);
}
void Instance::uiParameters(const Json& values) {
  unsigned mask = 0;
  for (int i = 0; i < ParamCount; i++)
    if (values.contains(keys[i])) {
      double v = values.at(keys[i]);
      if (std::isfinite(v) && controls[i].exchange(clamp(v, lows[i], highs[i])) != v)
        mask |= 1u << i;
    }
  if (!mask)
    return;
  changed.fetch_or(mask);
  if (hostParams && hostParams->request_flush)
    hostParams->request_flush(host);
  if (hostState && hostState->mark_dirty)
    hostState->mark_dirty(host);
}
void Instance::panic() {
  if (current)
    current->engine.reset();
  runtimes.retire(previous);
  previous = nullptr;
  fade = 0;
  previews.retire(preview);
  preview = nullptr;
  scope.fill(0);
  meterFrames = 0;
  cpuSeconds = 0;
  scopeAt = 0;
}
void Instance::begin(const EndSink& ends) {
  if (auto* next = runtimes.take()) {
    if (next->preserve && current) {
      try {
        next->engine.adopt(current->engine);
      } catch (...) {
        runtimes.retire(next);
        throw;
      }
    }
    runtimes.retire(previous);
    previous = nullptr;
    fade = 0;
    if (next->preserve && current && current->engine.count()) {
      previous = current;
      fade = fadeLen = int(std::ceil(sampleRate * .007));
    } else {
      if (current && !next->preserve) {
        current->engine.ends = ends;
        current->engine.reset();
        current->engine.ends = {};
      }
      runtimes.retire(current);
    }
    current = next;
  }
  if (!current)
    return;
  auto& e = current->engine;
  e.ends = ends;
  for (int i = 0; i < ParamCount; ++i) {
    double v = controls[i];
    if (e.params[i] != v)
      e.parameter(i, v);
  }
  Event ev;
  while (events.pop(ev)) {
    switch (ev.type) {
    case Event::On:
      if (!e.noteOn(0, ev.note, -2 - ev.id, ev.value))
        rejected = ev.id;
      break;
    case Event::Off:
      e.noteOff(0, ev.note, -2 - ev.id);
      break;
    case Event::ReleaseUI:
      e.noteOff(-2, -1, -1);
      break;
    case Event::Kill:
      panic();
      break;
    case Event::StopPreview:
      previews.retire(preview);
      preview = nullptr;
      break;
    case Event::Bend:
      e.bends.fill(ev.value);
      break;
    }
  }
  if (auto* next = previews.take()) {
    previews.retire(preview);
    preview = next;
  }
  if (emergency.exchange(false))
    panic();
}
void Instance::event(const clap_event_header_t* h) {
  if (!h || h->space_id != CLAP_CORE_EVENT_SPACE_ID)
    return;
  auto* engine = current ? &current->engine : nullptr;
  if (h->type == CLAP_EVENT_PARAM_VALUE && h->size >= sizeof(clap_event_param_value_t)) {
    auto& ev = *reinterpret_cast<const clap_event_param_value_t*>(h);
    int i = int(ev.param_id - paramBase);
    if (i >= 0 && i < ParamCount && std::isfinite(ev.value)) {
      controls[i] = clamp(ev.value, lows[i], highs[i]);
      if (engine)
        engine->parameter(i, ev.value);
    }
    return;
  }
  if (!engine)
    return;
  auto& e = *engine;
  if (h->type <= CLAP_EVENT_NOTE_CHOKE && h->size >= sizeof(clap_event_note_t)) {
    auto& ev = *reinterpret_cast<const clap_event_note_t*>(h);
    if (ev.port_index > 0 || ev.channel >= 16 || ev.key > 127)
      return;
    if (h->type == CLAP_EVENT_NOTE_ON)
      e.noteOn(ev.channel, ev.key, ev.note_id, ev.velocity, true);
    else
      e.noteOff(ev.channel, ev.key, ev.note_id, h->type == CLAP_EVENT_NOTE_CHOKE);
  } else if (h->type == CLAP_EVENT_MIDI && h->size >= sizeof(clap_event_midi_t)) {
    auto& ev = *reinterpret_cast<const clap_event_midi_t*>(h);
    auto* m = ev.data;
    int channel = m[0] & 15, cmd = m[0] & 240;
    if (m[1] > 127 || m[2] > 127)
      return;
    if (cmd == 144 && m[2])
      e.noteOn(channel, m[1], -1, m[2] / 127.);
    else if (cmd == 128 || cmd == 144)
      e.noteOff(channel, m[1], -1, false, true);
    else if (cmd == 224)
      e.bends[channel] = 2 * ((m[2] * 128 + m[1]) / 8192. - 1);
    else if (cmd == 176) {
      if (m[1] == 64)
        e.sustain(channel, m[2] >= 64);
      if (m[1] == 120 || m[1] == 123) {
        e.sustain(channel, false);
        e.noteOff(channel, -1, -1, m[1] == 120);
      }
      if (m[1] == 121) {
        e.sustain(channel, false);
        e.bends[channel] = 0;
      }
    }
  }
}
void Instance::emit(const clap_output_events_t* out) {
  unsigned mask = changed.exchange(0);
  for (int i = 0; i < ParamCount && mask; i++)
    if (mask & (1u << i)) {
      double v = controls[i];
      if (current && current->engine.params[i] != v)
        current->engine.parameter(i, v);
      if (!out || !out->try_push)
        continue;
      clap_event_param_gesture_t gesture{};
      gesture.header = {sizeof(gesture), 0, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_PARAM_GESTURE_BEGIN,
                        CLAP_EVENT_IS_LIVE};
      gesture.param_id = paramBase + i;
      clap_event_param_value_t ev{};
      ev.header = {sizeof(ev), 0, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_PARAM_VALUE, CLAP_EVENT_IS_LIVE};
      ev.param_id = paramBase + i;
      ev.value = v;
      ev.note_id = ev.channel = ev.key = ev.port_index = -1;
      if (out->try_push(out, &gesture.header)) {
        out->try_push(out, &ev.header);
        gesture.header.type = CLAP_EVENT_PARAM_GESTURE_END;
        out->try_push(out, &gesture.header);
      } else
        changed.fetch_or(1u << i);
    }
}
void Instance::flush(const clap_input_events_t* in, const clap_output_events_t* out) {
  if (in)
    for (uint32_t i = 0; i < in->size(in); ++i) {
      auto* e = in->get(in, i);
      if (e && e->type == CLAP_EVENT_PARAM_VALUE)
        event(e);
    }
  emit(out);
}
void Instance::render(float* L, float* R, int n) {
  if (!n)
    return;
  current->engine.process(L, R, n);
  if (previous && fade) {
    Block a{}, b{};
    for (int base = 0; base < n && fade; base += Q) {
      int count = std::min(n - base, Q);
      previous->engine.process(a.data(), b.data(), count);
      for (int i = 0; i < count && fade; i++, fade--) {
        float t = float(fade) / fadeLen;
        L[base + i] += t * (a[i] - L[base + i]);
        R[base + i] += t * (b[i] - R[base + i]);
      }
    }
    if (!fade) {
      runtimes.retire(previous);
      previous = nullptr;
    }
  }
  if (preview) {
    auto& v = *preview;
    for (int i = 0; i < n; i++) {
      if (v.cursor >= v.left.size()) {
        previews.retire(preview);
        preview = nullptr;
        previewEnded = true;
        break;
      }
      size_t a = size_t(v.cursor), b = std::min(a + 1, v.left.size() - 1);
      double x = v.cursor - a,
             k = v.level * clamp(std::min(v.cursor, v.left.size() - v.cursor) / (.006 * v.hz));
      auto sample = [&](const Floats& data) { return float(k * (data[a] + x * (data[b] - data[a]))); };
      L[i] = limit(L[i] + sample(v.left));
      R[i] = limit(R[i] + sample(v.right.empty() ? v.left : v.right));
      v.cursor += v.hz / sampleRate;
    }
  }
  if (silent) {
    std::fill_n(L, n, 0);
    std::fill_n(R, n, 0);
  }
}
clap_process_status Instance::process(const clap_process_t& data) {
  const bool watched = observing.load(std::memory_order_relaxed);
  auto start = watched ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
  EndSink ends;
  if (data.out_events && data.out_events->try_push && data.frames_count) {
    ends.context = const_cast<clap_output_events_t*>(data.out_events);
    ends.push = [](void* target, int ch, int key, int id, uint32_t time) {
      auto out = static_cast<clap_output_events_t*>(target);
      clap_event_note_t end{};
      end.header = {sizeof(end), time, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_NOTE_END, 0};
      end.port_index = 0;
      end.channel = int16_t(ch);
      end.key = int16_t(key);
      end.note_id = id;
      out->try_push(out, &end.header);
    };
  }
  begin(ends);
  if (!current)
    return CLAP_PROCESS_ERROR;
  // Host event buffers are valid only until this process call returns.
  struct ClearSink {
    Engine& e;
    ~ClearSink() { e.ends = {}; }
  } guard{current->engine};
  if (!data.audio_outputs_count || !data.frames_count) {
    flush(data.in_events, data.out_events);
    return CLAP_PROCESS_CONTINUE;
  }
  auto& output = data.audio_outputs[0];
  if (!output.data32 || output.channel_count < 2)
    return CLAP_PROCESS_ERROR;
  float* L = output.data32[0];
  float* R = output.data32[1];
  output.constant_mask = 0;
  emit(data.out_events);
  uint32_t pos = 0, n = data.frames_count;
  if (data.in_events) {
    auto* in = data.in_events;
    const auto total = in->size(in);
    for (uint32_t i = 0; i < total; i++) {
      auto* h = in->get(in, i);
      if (!h)
        continue;
      auto at = std::clamp(h->time, pos, n - 1);
      render(L + pos, R + pos, int(at - pos));
      pos = at;
      current->engine.ends.offset = at;
      event(h);
    }
  }
  render(L + pos, R + pos, int(n - pos));
  auto& e = current->engine;
  if (watched) {
    for (uint32_t i = 0; i < n; i++) {
      scope[scopeAt] = .5f * (L[i] + R[i]);
      scopeAt = (scopeAt + 1) % scope.size();
    }
    meterFrames += int(n);
    cpuSeconds += std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    if (meterFrames >= sampleRate / 24) {
      int addr = probe;
      e.observe(meter, addr < 0 ? -1 : addr / 64, addr < 0 ? -1 : addr % 64);
      meter.load = cpuSeconds * sampleRate / meterFrames;
      meter.generation = current->generation;
      for (size_t i = 0; i < scope.size(); i++)
        meter.scope[i] = scope[(scopeAt + i) % scope.size()];
      levels.push(meter);
      meterFrames = 0;
      cpuSeconds = 0;
      e.peakL = e.peakR = 0;
      e.hot = false;
    }
  }
  return CLAP_PROCESS_CONTINUE;
}
static const clap_plugin_audio_ports_t ports{
    [](const Plugin*, bool input) -> uint32_t { return input ? 0 : 1; },
    [](const Plugin*, uint32_t i, bool input, clap_audio_port_info_t* info) {
      if (i || input || !info)
        return false;
      *info = {};
      info->id = 1;
      std::strcpy(info->name, "Main");
      info->flags = CLAP_AUDIO_PORT_IS_MAIN;
      info->channel_count = 2;
      info->port_type = CLAP_PORT_STEREO;
      info->in_place_pair = CLAP_INVALID_ID;
      return true;
    }};
static const clap_plugin_note_ports_t notes{
    [](const Plugin*, bool input) -> uint32_t { return input ? 1 : 0; },
    [](const Plugin*, uint32_t i, bool input, clap_note_port_info_t* info) {
      if (i || !input || !info)
        return false;
      *info = {};
      info->id = 1;
      std::strcpy(info->name, "Notes");
      info->supported_dialects = CLAP_NOTE_DIALECT_CLAP | CLAP_NOTE_DIALECT_MIDI;
      info->preferred_dialect = CLAP_NOTE_DIALECT_CLAP;
      return true;
    }};
static const clap_plugin_params_t params{
    [](const Plugin*) -> uint32_t { return ParamCount; },
    [](const Plugin*, uint32_t i, clap_param_info_t* info) {
      if (i >= ParamCount || !info)
        return false;
      *info = {};
      info->id = paramBase + i;
      info->flags = CLAP_PARAM_IS_AUTOMATABLE;
      std::strcpy(info->name, names[i]);
      info->default_value = initial[i];
      info->min_value = lows[i];
      info->max_value = highs[i];
      return true;
    },
    [](const Plugin* p, clap_id id, double* out) {
      auto k = id - paramBase;
      if (k >= ParamCount || !out)
        return false;
      *out = self(p).controls[k];
      return true;
    },
    [](const Plugin*, clap_id id, double value, char* dst, uint32_t size) {
      auto k = id - paramBase;
      if (k >= ParamCount || !size || !dst)
        return false;
      bool pct = k != Level && k != Speed;
      int n = std::snprintf(dst, size, "%.12g%s", pct ? 100 * value : value,
                            pct          ? " %"
                            : k == Level ? " dB"
                                         : " x");
      return n >= 0 && uint32_t(n) < size;
    },
    [](const Plugin*, clap_id id, const char* text, double* out) {
      auto k = id - paramBase;
      if (k >= ParamCount || !text || !out)
        return false;
      char* end = nullptr;
      double v = std::strtod(text, &end);
      if (end == text || !std::isfinite(v))
        return false;
      if (k != Level && k != Speed)
        v /= 100;
      *out = clamp(v, lows[k], highs[k]);
      return true;
    },
    [](const Plugin* p, const clap_input_events_t* in, const clap_output_events_t* out) {
      self(p).flush(in, out);
    }};
static const clap_plugin_state_t stateIO{
    [](const Plugin* p, const clap_ostream_t* stream) {
      if (!stream || !stream->write)
        return false;
      try {
        auto bytes = packState(self(p).document());
        for (size_t pos = 0; pos < bytes.size();) {
          auto n = stream->write(stream, bytes.data() + pos, bytes.size() - pos);
          if (n <= 0 || uint64_t(n) > bytes.size() - pos)
            return false;
          pos += n;
        }
        return true;
      } catch (...) {
        return false;
      }
    },
    [](const Plugin* p, const clap_istream_t* stream) {
      if (!stream || !stream->read)
        return false;
      try {
        Bytes bytes;
        std::array<uint8_t, 16384> block;
        for (;;) {
          auto n = stream->read(stream, block.data(), block.size());
          if (n == 0)
            break;
          if (n < 0 || n > int(block.size()) || bytes.size() + n > maxStateBytes)
            return false;
          bytes.insert(bytes.end(), block.begin(), block.begin() + n);
        }
        auto& s = self(p);
        s.change(unpackState(bytes), false, false);
        s.editor.reload();
        return true;
      } catch (...) {
        return false;
      }
    }};
static const clap_plugin_tail_t tails{[](const Plugin* p) { return self(p).tail.load(); }};
static const clap_plugin_preset_load_t presets{
    [](const Plugin* p, uint32_t kind, const char* location, const char* key) {
      if (kind != CLAP_PRESET_DISCOVERY_LOCATION_PLUGIN || !key || !*key)
        return false;
      char* end = nullptr;
      long i = std::strtol(key, &end, 10);
      if (*end || i < 0 || i >= int(std::size(factoryNames)))
        return false;
      try {
        auto& s = self(p);
        s.loadFactory(int(i), true);
        auto* ext =
            static_cast<const clap_host_preset_load_t*>(s.host->get_extension(s.host, CLAP_EXT_PRESET_LOAD));
        if (ext && ext->loaded)
          ext->loaded(s.host, kind, location, key);
        return true;
      } catch (...) {
        return false;
      }
    }};
const void* extension(const Plugin*, const char* id) {
  if (!id)
    return nullptr;
  if (!std::strcmp(id, CLAP_EXT_AUDIO_PORTS))
    return &ports;
  if (!std::strcmp(id, CLAP_EXT_NOTE_PORTS))
    return &notes;
  if (!std::strcmp(id, CLAP_EXT_PARAMS))
    return &params;
  if (!std::strcmp(id, CLAP_EXT_STATE))
    return &stateIO;
  if (!std::strcmp(id, CLAP_EXT_GUI))
    return &gui;
  if (!std::strcmp(id, CLAP_EXT_TAIL))
    return &tails;
  if (!std::strcmp(id, CLAP_EXT_PRESET_LOAD) || !std::strcmp(id, CLAP_EXT_PRESET_LOAD_COMPAT))
    return &presets;
  return nullptr;
}
using Factory = clap_plugin_factory_t;
static const Factory factory{
    [](const Factory*) -> uint32_t { return 1; },
    [](const Factory*, uint32_t index) { return index == 0 ? &descriptor : nullptr; },
    [](const Factory*, const Host* host, const char* id) -> const Plugin* {
      if (!host || !id || std::strcmp(id, pluginID) || !clap_version_is_compatible(host->clap_version))
        return nullptr;
      try {
        return &(new Instance(host))->api;
      } catch (...) {
        return nullptr;
      }
    }};
using Provider = clap_preset_discovery_provider_t;
using Indexer = clap_preset_discovery_indexer_t;
using PresetFactory = clap_preset_discovery_factory_t;
static const clap_preset_discovery_provider_descriptor_t bankDesc{CLAP_VERSION, "org.partia.presets",
                                                                  "Partia Factory", "Partia"};
static const PresetFactory bankFactory{
    [](const PresetFactory*) -> uint32_t { return 1; },
    [](const PresetFactory*, uint32_t i) { return i ? nullptr : &bankDesc; },
    [](const PresetFactory*, const Indexer* index, const char* id) -> const Provider* {
      if (!id || !index || std::strcmp(id, bankDesc.id))
        return nullptr;
      return new (std::nothrow)
          Provider{&bankDesc,
                   const_cast<Indexer*>(index),
                   [](const Provider* p) {
                     auto* i = static_cast<Indexer*>(p->provider_data);
                     clap_preset_discovery_location_t loc{CLAP_PRESET_DISCOVERY_IS_FACTORY_CONTENT, "Partia",
                                                          CLAP_PRESET_DISCOVERY_LOCATION_PLUGIN, nullptr};
                     return i->declare_location(i, &loc);
                   },
                   [](const Provider* p) { delete p; },
                   [](const Provider*, uint32_t kind, const char*,
                      const clap_preset_discovery_metadata_receiver_t* out) {
                     if (kind != CLAP_PRESET_DISCOVERY_LOCATION_PLUGIN || !out)
                       return false;
                     clap_universal_plugin_id_t uid{"clap", pluginID};
                     for (size_t i = 0; i < std::size(factoryNames); i++) {
                       char key[16];
                       std::snprintf(key, sizeof key, "%u", unsigned(i));
                       if (!out->begin_preset(out, factoryNames[i], key))
                         break;
                       out->add_plugin_id(out, &uid);
                       if (out->add_creator)
                         out->add_creator(out, "Partia");
                       if (out->set_flags)
                         out->set_flags(out, CLAP_PRESET_DISCOVERY_IS_FACTORY_CONTENT);
                     }
                     return true;
                   },
                   [](const Provider*, const char*) -> const void* { return nullptr; }};
    }};
} // namespace partia

extern "C" CLAP_EXPORT const clap_plugin_entry_t clap_entry = {
    CLAP_VERSION, [](const char*) { return true; }, []() {},
    [](const char* id) -> const void* {
      if (!id)
        return nullptr;
      if (!std::strcmp(id, CLAP_PLUGIN_FACTORY_ID))
        return &partia::factory;
      if (!std::strcmp(id, CLAP_PRESET_DISCOVERY_FACTORY_ID) ||
          !std::strcmp(id, CLAP_PRESET_DISCOVERY_FACTORY_ID_COMPAT))
        return &partia::bankFactory;
      return nullptr;
    }};
