#include "host.hpp"
#include <objbase.h>
#include "factory.hpp"
#include <algorithm>
#include <cmath>
#include <chrono>
#include <iomanip>
#include <filesystem>
#include <sstream>
#include <thread>
#include <exception>

using namespace test;
using Clock = std::chrono::steady_clock;
State file(std::string path) {
  std::ifstream f(path, std::ios::binary);
  require(bool(f), "missing file");
  return State(std::istreambuf_iterator<char>(f), {});
}
State factoryState(int i) {
  return file("../generated/factory" + std::to_string(i) + ".bin");
}
double peak(Host& host, int count = 128) {
  double p = 0;
  for (auto* a : host.channels)
    for (int i = 0; i < count; i++) {
      require(std::isfinite(a[i]) && std::abs(a[i]) < 1.0001, "invalid sample");
      p = std::max(p, std::abs(double(a[i])));
    }
  return p;
}
void load(Host& h, State state) {
  require(h.load(state), "host state load");
}
void pump() {
  MSG m{};
  while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) {
    TranslateMessage(&m);
    DispatchMessageW(&m);
  }
}
void calibrate(Library& lib, double rate) {
  auto owner = create(lib, rate);
  auto& h = *owner;
  load(h, factoryState(7));
  h.start();
  h.block({{Change::Param, 0, 0}, {Change::On, 69, .86, 43, 91}});
  for (int i = 0; i < 43; i++)
    require(h.L[i] == 0 && h.R[i] == 0, "note before event offset");
  require(peak(h) > .000001, "missing note onset");
  std::cout << rate << " Hz, note at frame 43, Morph sweep";
  for (double t : {0., .25, .5, .75, 1., .5, 0.}) {
    h.block({{Change::Param, 0, t, 64}});
    for (int j = 0; j < rate * .08 / 128; j++)
      h.block();
    double last = 0;
    std::vector<double> crossings;
    for (int j = 0; j < rate * .095 / 128; j++) {
      h.block();
      for (int s = 0; s < 128; s++) {
        double x = h.L[s];
        if (last < 0 && x >= 0)
          crossings.push_back(j * 128 + s - x / (x - last));
        last = x;
      }
    }
    require(crossings.size() > 25, "insufficient cycles");
    double freq = rate * (crossings.size() - 1) / (crossings.back() - crossings.front());
    std::cout << " " << std::setprecision(7) << freq << std::flush;
    require(std::abs(freq - 440 * std::pow(1.25, t)) < .25, "Morph automation error");
  }
  h.block({{Change::Off, 69, 0, 17, 91}});
  require(peak(h) > .001, "release abruptly cut");
  for (int j = 0; j < rate * .16 / 128; j++)
    h.block();
  require(!peak(h), "release stuck");
  // A single callback contains both a mute and its restoration. Discarding
  // earlier automation points leaves energy in the middle of this buffer.
  h.block({{Change::On, 69, .85, 0, 92}});
  for (int i = 0; i < 30; i++)
    h.block();
  h.block({{Change::Param, 2, -96, 128}, {Change::Param, 2, -10, 768}}, 1024);
  require(peak(h) > .005, "empty start of automation block");
  for (int i = 300; i < 768; i++)
    require(std::max(std::abs(h.L[i]), std::abs(h.R[i])) < 1.e-10, "intra-block automation point lost");
  require(*std::max_element(h.L.begin() + 896, h.L.begin() + 1024) > .001, "intra-block unmute lost");
  h.block({{Change::Off, 69, 0, 10, 92}});
  for (int j = 0; j < rate * .17 / 128; j++)
    h.block();
  std::cout << ", released" << std::endl;
  if (lib.clap) {
    require(static_cast<Clap&>(h).ended == std::vector<int>{91, 92},
            "expected two NOTE_END messages after release");
    h.block({{Change::Midi, 60, 85}, {Change::Ctrl, 64, 127, 10}});
    for (int j = 0; j < 10; j++)
      h.block();
    h.block({{Change::Midi, 60, 0, 7}});
    for (int j = 0; j < rate * .18 / 128; j++)
      h.block();
    require(peak(h) > .001, "MIDI sustain cut note");
    h.block({{Change::Ctrl, 64, 0}});
    for (int j = 0; j < rate * .15 / 128; j++)
      h.block();
    require(!peak(h), "MIDI sustain stuck");
  }
  h.stop();
}
void recall(Library& lib) {
  auto h = create(lib, 48000);
  const auto N = std::size(partia::factoryNames);
  for (size_t i = 0; i < N + 2; i++) {
    std::string label = i < N ? partia::factoryNames[i] : i == N ? "matrix" : "full";
    if (i >= N)
      load(*h, file("../generated/" + label + ".bin"));
    else if (lib.clap)
      static_cast<Clap&>(*h).preset(int(i));
    else
      load(*h, factoryState(int(i)));
    h->start();
    auto ref = file("../generated/" + (i < N ? "oracle" + std::to_string(i) : label) + ".pcm");
    size_t samples = ref.size() / 8;
    const int keys[] = {57, 45, 48, 60, 33, 33, 33, 69, 57, 45, 45, 45, 45, 45, 45, 45, 57, 45, 33};
    double err = 0, max = 0;
    for (size_t start = 0; start < samples; start += 128) {
      if (start == 0)
        h->block({{Change::On, keys[i], .86, 0, 9}});
      else if (start >= 22560 && start < 22560 + 128)
        h->block({{Change::Off, keys[i], 0, 0, 9}});
      else
        h->block();
      max = std::max(max, peak(*h));
      for (int ch = 0; ch < 2; ch++)
        for (int k = 0; k < 128 && start + k < samples; k++) {
          float expected;
          memcpy(&expected, ref.data() + 4 * (samples * ch + start + k), 4);
          float actual = float(h->channels[ch][k] * std::min(1., (samples - start - k - 1) / 576.));
          err = std::max(err, std::abs(double(actual) - expected));
        }
    }
    h->block();
    require(!peak(*h), "preset tail stuck");
    h->stop();
    std::cout << "preset " << i + 1 << " " << label << " peak=" << max << " maxerr=" << err << std::endl;
    require(max > .0001 && err < .00002, "preset mismatch");
  }
  load(*h, file("../generated/unlimited.bin"));
  h->start();
  std::vector<Change> chord;
  if (lib.clap)
    static_cast<Clap&>(*h).ended.clear();
  for (int i = 0; i < 160; i++)
    chord.push_back({Change::On, 45 + i % 48, .04, 0, 700 + i});
  h->process(chord, 128);
  for (int j = 0; j < 40; j++)
    h->block();
  for (auto& note : chord)
    note.type = Change::Off;
  // Release the first 159 by ID. The last voice must survive the prewarm size,
  // duplicate pitches and any previous automatic admission ceiling.
  h->process({chord.data(), chord.size() - 1}, 128);
  for (int j = 0; j < 100; j++)
    h->block();
  require(peak(*h) > .00005, "160th voice missing");
  h->block({chord.back()});
  for (int j = 0; j < 100; j++)
    h->block();
  require(!peak(*h), "160th voice stuck");
  h->stop();
  if (lib.clap) {
    auto ids = static_cast<Clap&>(*h).ended;
    std::sort(ids.begin(), ids.end());
    require(ids.size() == 160, "NOTE_END count");
    for (int i = 0; i < 160; ++i)
      require(ids[i] == 700 + i, "NOTE_END identity");
  }
  std::cout << "160 note IDs, selective release and final silence passed" << std::endl;
  load(*h, factoryState(14));
  h->start();
  std::array<double, 6> values{.81, .725, -21., .36, -1.25, .44};
  for (int k = 0; k < 6; k++)
    h->block({{Change::Param, k, values[k], 48}});
  auto saved = h->save();
  require(saved.size() > 1000, "bad state");
  h->stop();
  h.reset();
  h = create(lib, 48000);
  load(*h, saved);
  h->start();
  h->block();
  bool valid = true;
  for (int k = 0; k < 6; k++) {
    std::cout << "Parameter " << k << " expected " << values[k] << " restored " << h->param(k) << std::endl;
    if (std::abs(h->param(k) - values[k]) >= .00001)
      valid = false;
  }
  require(valid, "parameter recall");
  auto again = h->save();
  require(saved == again, "binary state drift");
  h->stop();
  auto bad = saved;
  bad.resize(50);
  require(!h->load(bad), "truncated state accepted");
  std::cout << "Recall with all six parameters, byte-stable state " << saved.size()
            << " bytes; truncated state rejected" << std::endl;
}
// Small, reproducible comparison of one chord. Loading and file I/O are outside
// the timed region. Run the same executable against either staged plugin.
void chord(Library& lib, const std::string& state, const std::string& capture) {
  auto h = create(lib, 48000);
  load(*h, file(state));
  h->start();
  std::array<Change, 8> attack{};
  for (int i = 0; i < 8; ++i)
    attack[i] = {Change::On, 45 + i * 2, .4, 0, 200 + i};
  constexpr int blocks = 320;
  std::vector<float> pcm(blocks * 256);
  std::vector<double> ms;
  ms.reserve(blocks);
  double maximum = 0;
  for (int j = 0; j < blocks; ++j) {
    auto start = Clock::now();
    if (j == 0)
      h->process(attack, 128);
    else
      h->block();
    if (j >= 32)
      ms.push_back(std::chrono::duration<double, std::milli>(Clock::now() - start).count());
    maximum = std::max(maximum, peak(*h));
    for (int ch = 0; ch < 2; ++ch)
      std::copy_n(h->channels[ch], 128, pcm.data() + j * 256 + ch * 128);
  }
  h->stop();
  require(maximum > .001, "silent chord");
  std::sort(ms.begin(), ms.end());
  std::cout << state << " 8 notes 48k/128, " << ms.size() << " callbacks, median "
            << ms[ms.size()/2] << " ms p95 " << ms[ms.size()*95/100] << " ms peak " << maximum << std::endl;
  if (!capture.empty()) {
    std::ofstream out(capture, std::ios::binary);
    out.write(reinterpret_cast<const char*>(pcm.data()), pcm.size() * sizeof(float));
    require(bool(out), "chord capture");
  }
}
void profile(Library& lib) {
  auto h = create(lib, 48000);
  for (int preset : {0, 4, 13, 14, 15, 16}) {
    load(*h, factoryState(preset));
    h->start();
    std::array<Change, 8> attack{};
    for (int i = 0; i < 8; i++)
      attack[i] = {Change::On, 45 + i * 2, .4, 0, 200 + i};
    h->process(attack, 128);
    for (int j = 0; j < 256; j++)
      h->block();
    std::vector<double> ms;
    ms.reserve(1600);
    double total = 0;
    int missed = 0;
    for (int j = 0; j < 1600; j++) {
      auto t = Clock::now();
      h->block();
      auto elapsed = std::chrono::duration<double, std::milli>(Clock::now() - t).count();
      total += elapsed;
      ms.push_back(elapsed);
      if (elapsed > 128. / 48)
        ++missed;
      require(peak(*h) > .0000001, "silent benchmark");
    }
    std::sort(ms.begin(), ms.end());
    std::cout << "8 voices, " << partia::factoryNames[preset] << ", 128 frames: avg " << total / ms.size()
              << " ms p99 " << ms[1584] << " ms max " << ms.back() << " ms, over 2.667ms " << missed
              << std::endl;
    h->stop();
  }
}
void realtime(Library& lib) {
  auto h = create(lib, 48000);
  load(*h, factoryState(16));
  h->clocked = true;
  h->start();
  constexpr int perSecond = 375, hold = 25 * perSecond, blocks = 30 * perSecond;
  std::array<Change, 8> attacks{}, releases{};
  for (int i = 0; i < 8; i++) {
    attacks[i] = {Change::On, 43 + i * 2, .6, 0, 100 + i};
    releases[i] = {Change::Off, 43 + i * 2, 0, 0, 100 + i};
  }
  std::atomic<int> tick = 0;
  std::vector<double> times(blocks), lateness(blocks);
  std::exception_ptr problem;
  int silent = 0, late = 0, over = 0, tail = 0;
  double peakLevel = 0;
  std::thread audio([&] {
    HANDLE timer = CreateWaitableTimerExW(nullptr, nullptr, 0x2, TIMER_ALL_ACCESS);
    try {
      for (int j = 0; j < 128; j++)
        h->block();
      auto base = Clock::now();
      for (int i = 0; i < blocks; i++) {
        auto goal = base + std::chrono::nanoseconds(int64_t(i) * 1000000000 / perSecond);
        if (timer) {
          auto ns = std::chrono::duration_cast<std::chrono::nanoseconds>(goal - Clock::now()).count();
          if (ns > 270000) {
            LARGE_INTEGER due{};
            due.QuadPart = -(ns - 240000) / 100;
            if (SetWaitableTimer(timer, &due, 0, nullptr, nullptr, FALSE))
              WaitForSingleObject(timer, 20);
          }
        }
        while (Clock::now() < goal)
          YieldProcessor();
        auto start = Clock::now();
        if (i == 0)
          h->process(attacks, 128);
        else if (i == hold)
          h->process(releases, 128);
        else if (i < hold && i % 6 == 0)
          h->block({{Change::Param, 0, .48 + .43 * std::sin(i * .0021), 39}});
        else
          h->block();
        auto end = Clock::now();
        times[i] = std::chrono::duration<double, std::milli>(end - start).count();
        lateness[i] = std::chrono::duration<double, std::milli>(start - goal).count();
        over += times[i] > 1000. / perSecond;
        late += lateness[i] + times[i] > 1000. / perSecond;
        auto top = peak(*h);
        peakLevel = std::max(peakLevel, top);
        if (i >= hold && top > 1e-8)
          tail = i - hold;
        if (i > 10 && i < hold && top == 0)
          ++silent;
        tick.store(i + 1);
      }
      require(peak(*h) == 0, "real-time release not silent");
    } catch (...) {
      problem = std::current_exception();
    }
    if (timer)
      CloseHandle(timer);
    tick.store(blocks);
  });
  int snapshots = 0;
  State copy;
  while (tick.load() < blocks) {
    pump();
    h->poll();
    if (snapshots < 3 && tick.load() > (snapshots + 1) * 6 * perSecond) {
      copy = h->save();
      snapshots++;
    }
    Sleep(3);
  }
  audio.join();
  if (problem)
    std::rethrow_exception(problem);
  h->stop();
  std::sort(times.begin(), times.end());
  std::sort(lateness.begin(), lateness.end());
  std::cout << "Echo Bloom, 30 seconds, 8 voices, 48000 Hz, 128 frames, " << blocks << " callbacks, "
            << snapshots << " concurrent saves, " << silent << " silent held blocks, peak=" << peakLevel
            << " tail=" << double(tail) / perSecond << "s, render p50=" << times[blocks / 2]
            << "ms p99=" << times[blocks * 99 / 100] << "ms max=" << times.back()
            << "ms, render over budget=" << over << ", scheduler p99=" << lateness[blocks * 99 / 100]
            << "ms, completed after deadline=" << late << std::endl;
  require(!silent && tail > perSecond && snapshots == 3, "clocked audio test");
  load(*h, copy);
}
void editorTest(Library& lib) {
  std::string format = lib.clap ? "clap" : "vst3", fileName = "gui_" + format;
  std::filesystem::remove(fileName + ".in");
  auto h = create(lib, 48000);
  h->start();
  HWND win = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, L"STATIC", L"Partia QA",
                             WS_POPUP | WS_CLIPCHILDREN, -20000, -20000, 1280, 800, nullptr, nullptr,
                             GetModuleHandleW(nullptr), nullptr);
  require(win, "parent window");
  ShowWindow(win, SW_SHOWNOACTIVATE);
  auto attach = [&]() {
    require(h->attach(win), "editor attach");
    h->resize(1280, 800);
    std::cout << "ATTACHED" << std::endl;
  };
  attach();
  auto begin = Clock::now(), last = begin;
  State saved;
  bool run = true;
  double top = 0;
  int steps = 0, seq = 0;
  auto due = begin;
  while (run && Clock::now() - begin < std::chrono::seconds(150)) {
    pump();
    h->poll();
    if (std::filesystem::exists(fileName + ".in")) {
      std::string cmd;
      {
        std::ifstream f(fileName + ".in");
        std::getline(f, cmd);
      }
      std::filesystem::remove(fileName + ".in");
      std::istringstream input(cmd);
      std::string op;
      input >> op;
      if (op == "quit")
        run = false;
      if (op == "resize") {
        int w, hgt;
        input >> w >> hgt;
        SetWindowPos(win, nullptr, 0, 0, w, hgt, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOZORDER);
        h->resize(w, hgt);
      }
      if (op == "on")
        h->block({{Change::On, 69, .86, 0, 72}});
      if (op == "off")
        h->block({{Change::Off, 69, 0, 0, 72}});
      if (op == "morph") {
        double v = 0;
        input >> v;
        h->block({{Change::Param, 0, v, 0}});
      }
      if (op == "save") {
        saved = h->save();
        std::ofstream f(fileName + ".pan", std::ios::binary);
        f.write((const char*)saved.data(), saved.size());
      }
      if (op == "close")
        h->close();
      if (op == "open")
        attach();
      if (op == "recall") {
        h->close();
        h->stop();
        h.reset();
        pump();
        h = create(lib, 48000);
        load(*h, saved);
        h->start();
        attach();
      }
      std::cout << "DONE " << ++seq << " " << op << std::endl;
    }
    auto now = Clock::now();
    if (now >= due) {
      h->block();
      top = std::max(top, peak(*h));
      ++steps;
      due += std::chrono::microseconds(2667);
      if (now - due > std::chrono::milliseconds(80))
        due = now;
    }
    if (now - last > std::chrono::milliseconds(100)) {
      std::cout << "M " << top << " " << h->param(0) << " " << h->edits() << " " << steps << std::endl;
      top = 0;
      last = now;
    }
    Sleep(1);
  }
  h->close();
  h->stop();
  h.reset();
  DestroyWindow(win);
  pump();
  require(!run, "QA control timeout");
}
int main(int argc, char** argv) {
  if (argc < 2)
    return 2;
  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  try {
    {
      bool clap = std::string(argv[1]) == "clap";
      Library library(clap);
      std::cout << (clap ? "CLAP" : "VST3") << " x64 loaded" << std::endl;
      std::string cmd = argc > 2 ? argv[2] : "all";
      if (cmd == "gui")
        editorTest(library);
      else if (cmd == "chord" && argc >= 4)
        chord(library, argv[3], argc >= 5 ? argv[4] : "");
      else if (cmd == "realtime")
        realtime(library);
      else {
        if (cmd == "all" || cmd == "audio") {
          for (double rate : {44100, 48000, 96000})
            calibrate(library, rate);
          recall(library);
        }
        if (cmd == "all" || cmd == "profile")
          profile(library);
      }
    }
    CoUninitialize();
    std::cout << "PASS" << std::endl;
    return 0;
  } catch (const std::exception& e) {
    std::cerr << "FAIL " << e.what() << std::endl;
    return 1;
  }
}
