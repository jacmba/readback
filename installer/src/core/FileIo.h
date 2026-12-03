#pragma once
// Binary file helpers (whole file in memory).
#include <filesystem>
#include <optional>
#include <string>

namespace rbsetup {

std::optional<std::string> readFileBytes(const std::filesystem::path& path);
// Writes through a temporary file and replaces the target. The parent folder is created if needed.
bool writeFileBytes(const std::filesystem::path& path, const std::string& bytes, std::string* error = nullptr);

} // namespace rbsetup
