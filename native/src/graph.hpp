#pragma once
#include "model.hpp"
#include <nlohmann/json.hpp>
#include <map>
namespace partia {
using Json = nlohmann::json;
using Bytes = std::vector<uint8_t>;
constexpr size_t maxStateBytes = 128u << 20;
Bytes packState(const Json&);
Json unpackState(std::span<const uint8_t>);
Floats decodeFloats(const std::string&, size_t maxSamples);
std::shared_ptr<const Bank> decodeBank(const Json& material);
using WaveCache = std::map<int, std::shared_ptr<const Floats>>;
Plan readPlan(const Json& data, std::shared_ptr<const Bank> bank, const WaveCache* previous = nullptr);
inline Plan readPlan(const Json& data) {
  return readPlan(data, decodeBank(data.at("material")));
}
void check(bool ok, const char* desc);
} // namespace partia
