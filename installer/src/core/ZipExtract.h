#pragma once
// Reads a zip held in memory (the RCDATA payload) with miniz.
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace rbsetup {

// Entry name -> relative path with '/' separators. Backslashes (Compress-Archive of PowerShell 5) become '/'.
// Rejects absolute paths, drive letters, empty names and ".." components.
std::optional<std::string> sanitizeEntryName(std::string_view name);

struct ZipEntry {
    uint32_t index = 0;
    std::string name; // sanitized, '/' separators; directories end with '/'
    uint64_t size = 0;
    bool isDirectory = false;
};

class ZipArchive {
public:
    ZipArchive();
    ~ZipArchive();
    ZipArchive(const ZipArchive&) = delete;
    ZipArchive& operator=(const ZipArchive&) = delete;

    // The memory must stay valid while the archive is used.
    bool open(const void* data, size_t size, std::string* error = nullptr);
    size_t entryCount() const { return entries_.size(); }
    const ZipEntry& entry(size_t i) const { return entries_[i]; }
    const std::vector<ZipEntry>& entries() const { return entries_; }
    // Extracts a file entry to `destination` (parent folders are created).
    bool extract(const ZipEntry& entry, const std::filesystem::path& destination, std::string* error = nullptr);

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
    std::vector<ZipEntry> entries_;
};

} // namespace rbsetup
