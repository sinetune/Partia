#include "plugin.hpp"
#undef WIN32_LEAN_AND_MEAN
#include <webview/webview.h>
#include <commctrl.h>
#include <shlobj.h>

namespace partia {
namespace detail = webview::detail;
static bool supported(const char* api, bool floating) {
  return !floating && api && std::strcmp(api, CLAP_WINDOW_API_WIN32) == 0;
}
struct Editor::Window {
  Editor& owner;
  HWND handle = nullptr;
  bool com = false, ready = false, showing = false;
  detail::mswebview2::loader loader;
  detail::webview2_com_handler* handler = nullptr;
  ICoreWebView2Controller* controller = nullptr;
  ICoreWebView2* view = nullptr;
  std::wstring dataDir;
  Meter sample{};
  Params previous{};
  double lastRate = 0;
  std::shared_ptr<Window*> life;
  explicit Window(Editor& e) : owner(e), life(std::make_shared<Window*>(this)) {}
  ~Window() {
    *life = nullptr;
    if (handle && IsWindow(handle)) {
      KillTimer(handle, 1);
      RemoveWindowSubclass(handle, proc, 1);
    }
    if (controller)
      controller->Close();
    if (view)
      view->Release();
    if (controller)
      controller->Release();
    if (handler)
      handler->Release();
    if (handle && IsWindow(handle))
      DestroyWindow(handle);
    if (com)
      CoUninitialize();
  }
  static LRESULT CALLBACK proc(HWND h, UINT msg, WPARAM w, LPARAM l, UINT_PTR, DWORD_PTR ref) {
    auto* win = reinterpret_cast<Window*>(ref);
    try {
      if (msg == WM_TIMER && w == 1) {
        win->tick();
        return 0;
      }
      if (msg == WM_SIZE || msg == WM_MOVE)
        win->fit();
      if (msg == WM_SETFOCUS && win->controller)
        win->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
      if (msg == WM_NCDESTROY) {
        RemoveWindowSubclass(h, proc, 1);
        win->handle = nullptr;
      }
    } catch (...) {
    }
    return DefSubclassProc(h, msg, w, l);
  }
  void fit() {
    if (!controller || !handle)
      return;
    RECT r{};
    GetClientRect(handle, &r);
    controller->put_Bounds(r);
    controller->NotifyParentWindowPositionChanged();
  }
  void send(const Json& data) {
    if (view && ready)
      view->PostWebMessageAsJson(
          detail::widen_string(data.dump(-1, ' ', false, Json::error_handler_t::replace)).c_str());
  }
  void snapshot() {
    if (!ready)
      return;
    auto& p = owner.plugin;
    for (int i = 0; i < ParamCount; i++)
      previous[i] = p.controls[i];
    lastRate = p.sampleRate;
    send({{"type", "restore"}, {"state", p.document(true)}, {"rate", lastRate}, {"muted", p.silent.load()}});
  }
  void tick() {
    auto& p = owner.plugin;
    p.runtimes.collect();
    p.previews.collect();
    if (!ready)
      return;
    Json v = Json::object();
    for (int i = 0; i < ParamCount; i++) {
      auto value = p.controls[i].load();
      if (value != previous[i]) {
        v[keys[i]] = value;
        previous[i] = value;
      }
    }
    if (lastRate != p.sampleRate || !v.empty()) {
      lastRate = p.sampleRate;
      send({{"type", "params"}, {"values", v}, {"rate", lastRate}});
    }
    if (p.previewEnded.exchange(false))
      send({{"type", "previewEnd"}});
    auto rejected = p.rejected.exchange(-1);
    if (rejected >= 0)
      send({{"type", "busy"}, {"id", rejected}});
    bool fresh = false;
    while (p.levels.pop(sample))
      fresh = true;
    auto& m = sample;
    if (!fresh || m.generation != p.generation)
      return;
    Json data = {{"type", "meter"},
                 {"load", m.load},
                 {"meter",
                  {{"notes", m.notes},
                   {"held", m.held},
                   {"note", m.note},
                   {"oscillators", m.oscillators},
                   {"position", m.position},
                   {"amount", m.amount},
                   {"hot", m.hot},
                   {"peakL", m.levelL},
                   {"peakR", m.levelR},
                   {"levels", Json::object()}}}};
    data["keysDown"] = Json::array();
    for (size_t i = 0; i < m.keysDown.size(); i++)
      if (m.keysDown[i])
        data["keysDown"].push_back(i);
    auto& layers = p.state.at("layers");
    if (m.randomMaster.unit >= 0)
      data["meter"]["randomTrace"]["master"] = {m.randomMaster.seed, m.randomMaster.cycle};
    int bins = 0;
    for (size_t i = 0; i < layers.size(); i++) {
      const auto& l = layers[i];
      auto id = p.state["patch"]["groups"].at(l["group"].get<int>())["id"].get<std::string>();
      data["meter"]["levels"][id] = m.levels[i];
      const auto& trace = m.randomSteps[i];
      if (trace.unit >= 0) {
        const auto node = l["steps"].at(trace.unit)["u"]["id"].get<std::string>();
        data["meter"]["randomTrace"][id + ":" + node] = {trace.seed, trace.cycle};
      }
      bins += int(l["ids"].size());
    }
    if (m.notes || m.levelL || m.levelR) {
      data["scope"] = m.scope;
      data["visual"] = Json::array();
      for (int i = 0; i < std::min(bins * 3, int(m.visual.size())); i++)
        data["visual"].push_back(m.visual[i]);
      if (m.group >= 0 && m.unit >= 0 && m.group < int(layers.size()) &&
          m.unit < int(layers[m.group]["steps"].size())) {
        data["probe"] = m.probe;
        data["settings"] = m.settings;
        data["node"] = layers[m.group]["steps"][m.unit]["u"]["id"];
        data["layer"] = p.state["patch"]["groups"].at(layers[m.group]["group"].get<int>())["id"];
      }
    }
    send(data);
  }
  void onMessage(const std::string& message) {
    try {
      owner.plugin.handle(message);
    } catch (const std::exception& e) {
      send({{"type", "error"}, {"message", e.what()}});
    }
  }
  bool attach(HWND parent) {
    if (!IsWindow(parent))
      return false;
    HRESULT hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    com = SUCCEEDED(hr);
    if (!com)
      return false;
    handle = CreateWindowExW(WS_EX_CONTROLPARENT, L"STATIC", L"Partia", WS_CLIPCHILDREN | WS_CHILD, 0, 0,
                             owner.width, owner.height, parent, nullptr, GetModuleHandleW(nullptr), nullptr);
    if (!handle || !SetWindowSubclass(handle, proc, 1, DWORD_PTR(this)))
      return false;
    wchar_t local[MAX_PATH]{};
    if (FAILED(SHGetFolderPathW(nullptr, CSIDL_LOCAL_APPDATA, nullptr, 0, local)))
      return false;
    dataDir = std::wstring(local) + L"\\Partia\\WebView2";
    handler = new detail::webview2_com_handler(
        handle,
        [p = life](const std::string& s) {
          if (*p)
            (*p)->onMessage(s);
        },
        [p = life](ICoreWebView2Controller* c, ICoreWebView2* v) {
          if (!*p) {
            if (c)
              c->Close();
            if (v)
              v->Release();
            return;
          }
          auto& w = **p;
          if (!v || !c) {
            SetWindowTextW(w.handle, L"Partia requires the WebView2 Runtime");
            return;
          }
          c->AddRef();
          w.controller = c;
          w.view = v;
          ICoreWebView2Settings* settings = nullptr;
          if (SUCCEEDED(v->get_Settings(&settings)) && settings) {
            settings->put_AreDefaultContextMenusEnabled(FALSE);
            settings->put_AreDevToolsEnabled(FALSE);
            settings->put_IsStatusBarEnabled(FALSE);
            settings->put_IsZoomControlEnabled(FALSE);
            settings->Release();
          }
          w.fit();
          c->put_IsVisible(w.showing);
          try {
            auto html = resource(101);
            v->NavigateToString(
                detail::widen_string(std::string((const char*)html.data(), html.size())).c_str());
          } catch (...) {
            SetWindowTextW(w.handle, L"Partia editor is unavailable");
          }
        });
    handler->set_attempt_handler([p = life]() -> HRESULT {
      if (!*p)
        return E_ABORT;
      auto& w = **p;
      return w.loader.create_environment_with_options(nullptr, w.dataDir.c_str(), nullptr, w.handler);
    });
    handler->try_create_environment();
    SetTimer(handle, 1, 35, nullptr);
    return true;
  }
};
Editor::Editor(Instance& p) : plugin(p) {
}
Editor::~Editor() {
  close();
}
void Editor::reload() {
  if (window)
    window->snapshot();
}
bool Editor::attach(void* parent) {
  if (!created || !parent)
    return false;
  window = std::make_unique<Window>(*this);
  if (window->attach(static_cast<HWND>(parent)))
    return true;
  window.reset();
  return false;
}
void Editor::close() {
  if (!created && !window)
    return;
  plugin.observing = false;
  if (window && plugin.active)
    plugin.request({Event::ReleaseUI});
  window.reset();
  created = false;
}
void Editor::resize() {
  if (window && window->handle) {
    SetWindowPos(window->handle, nullptr, 0, 0, width, height, SWP_NOACTIVATE | SWP_NOZORDER);
    window->fit();
  }
}
bool Editor::show(bool visible) {
  if (!window || !window->handle)
    return false;
  plugin.observing = visible;
  window->showing = visible;
  ShowWindow(window->handle, visible ? SW_SHOWNA : SW_HIDE);
  if (window->controller)
    window->controller->put_IsVisible(visible);
  if (!visible)
    plugin.request({Event::ReleaseUI});
  return true;
}
void Instance::handle(const std::string& msg) {
  if (!editor.window || msg.size() > maxStateBytes)
    return;
  auto m = Json::parse(msg);
  auto type = m.at("type").get<std::string>();
  if (type == "ready") {
    editor.window->ready = true;
    editor.reload();
    return;
  }
  if (!editor.window->ready)
    return;
  if (type == "patch") {
    bool keep = m.value("keep", true);
    change(std::move(m.at("data")), keep, true);
  } else if (type == "params")
    uiParameters(m.at("values"));
  else if (type == "on")
    request({Event::On, m.at("id"), m.at("note"), m.at("velocity")});
  else if (type == "off")
    request({Event::Off, m.at("id"), -1});
  else if (type == "kill")
    request({Event::Kill});
  else if (type == "mute") {
    silent = m.at("value").get<bool>();
    if (silent)
      request({Event::Kill});
  } else if (type == "bend")
    request({Event::Bend, 0, 0, m.at("value")});
  else if (type == "stopPreview") {
    previews.publish(nullptr);
    request({Event::StopPreview});
  } else if (type == "preview") {
    auto next = std::make_unique<Preview>();
    next->left = decodeFloats(m.at("left").get_ref<const std::string&>(), 2000000);
    if (m.contains("right"))
      next->right = decodeFloats(m.at("right").get_ref<const std::string&>(), 2000000);
    check(next->right.empty() || next->right.size() == next->left.size(), "Preview lengths");
    next->hz = clamp(m.at("rate"), 8000, 192000);
    next->level = std::min(.86, .75 * gain(controls[Level] + 10));
    previewEnded = false;
    previews.publish(next.release());
    if (host->request_process)
      host->request_process(host);
  } else if (type == "probe") {
    int value = -1;
    auto& layers = state.at("layers");
    for (size_t i = 0; i < layers.size(); i++) {
      const auto& l = layers[i];
      if (state["patch"]["groups"].at(l.at("group").get<int>())["id"] != m.at("group"))
        continue;
      for (size_t j = 0; j < l.at("steps").size(); j++)
        if (l["steps"][j]["u"]["id"] == m.at("unit"))
          value = int(i * 64 + j);
    }
    probe = value;
  }
}
const clap_plugin_gui_t gui{
    [](const Plugin*, const char* api, bool floating) { return supported(api, floating); },
    [](const Plugin*, const char** api, bool* floating) {
      if (!api || !floating)
        return false;
      *api = CLAP_WINDOW_API_WIN32;
      *floating = false;
      return true;
    },
    [](const Plugin* p, const char* api, bool floating) {
      auto& e = self(p).editor;
      if (e.created || !supported(api, floating))
        return false;
      e.created = true;
      return true;
    },
    [](const Plugin* p) { self(p).editor.close(); },
    [](const Plugin* p, double v) {
      if (!(v > 0 && v <= 8))
        return false;
      auto& e = self(p).editor;
      e.scale = v;
      return true;
    },
    [](const Plugin* p, uint32_t* w, uint32_t* h) {
      auto& e = self(p).editor;
      if (!w || !h)
        return false;
      *w = e.width;
      *h = e.height;
      return true;
    },
    [](const Plugin*) { return true; },
    [](const Plugin*, clap_gui_resize_hints_t* h) {
      if (!h)
        return false;
      *h = {true, true, false, 0, 0};
      return true;
    },
    [](const Plugin*, uint32_t* w, uint32_t* h) {
      if (!w || !h)
        return false;
      *w = std::clamp(*w, 980u, 8192u);
      *h = std::clamp(*h, 620u, 8192u);
      return true;
    },
    [](const Plugin* p, uint32_t w, uint32_t h) {
      auto& e = self(p).editor;
      if (w < 1 || h < 1 || w > 8192 || h > 8192)
        return false;
      e.width = int(w);
      e.height = int(h);
      e.resize();
      return true;
    },
    [](const Plugin* p, const clap_window_t* w) {
      try {
        return w && supported(w->api, false) && self(p).editor.attach(w->win32);
      } catch (...) {
        return false;
      }
    },
    [](const Plugin*, const clap_window_t*) { return false; },
    [](const Plugin*, const char*) {},
    [](const Plugin* p) { return self(p).editor.show(true); },
    [](const Plugin* p) { return self(p).editor.show(false); }};
} // namespace partia
