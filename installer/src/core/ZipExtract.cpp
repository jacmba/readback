#include "core/ZipExtract.h"

#include "core/Text.h"

#include <miniz.h>

#include <fstream>
#include <system_error>
#include <vector>

namespace fs = std::filesystem;

namespace rbsetup {

std::optional<std::string> sanitizeEntryName(std::string_view name)
{
    std::string n(name);
    for (auto& c : n) {
        if (c == '\\') {
            c = '/';
        }
    }
    if (n.empty() || n[0] == '/' || n.find(':') != std::string::npos) {
        return std::nullopt;
    }
    // each component must be non-"..", and an empty component (a//b) is collapsed
    std::string out;
    size_t pos = 0;
    while (pos < n.size()) {
        size_t slash = n.find('/', pos);
        const bool last = slash == std::string::npos;
        const std::string part = n.substr(pos, last ? std::string::npos : slash - pos);
        pos = last ? n.size() : slash + 1;
        if (part == "..") {
            return std::nullopt;
        }
        if (part.empty() || part == ".") {
            continue;
        }
        out += part;
        out += '/';
    }
    if (out.empty()) {
        return std::nullopt;
    }
    if (n.back() != '/') {
        out.pop_back(); // a file: no trailing slash
    }
    return out;
}

struct ZipArchive::Impl {
    mz_zip_archive zip{};
    bool open = false;
};

ZipArchive::ZipArchive() : impl_(std::make_unique<Impl>()) {}

ZipArchive::~ZipArchive()
{
    if (impl_->open) {
        mz_zip_reader_end(&impl_->zip);
    }
}

bool ZipArchive::open(const void* data, size_t size, std::string* error)
{
    if (impl_->open) {
        mz_zip_reader_end(&impl_->zip);
        impl_->open = false;
        entries_.clear();
    }
    impl_->zip = mz_zip_archive{};
    if (!data || size == 0 || !mz_zip_reader_init_mem(&impl_->zip, data, size, 0)) {
        if (error) {
            *error = size == 0 ? "the payload is empty" : "the payload is not a valid zip";
        }
        return false;
    }
    impl_->open = true;
    const mz_uint count = mz_zip_reader_get_num_files(&impl_->zip);
    for (mz_uint i = 0; i < count; ++i) {
        mz_zip_archive_file_stat st;
        if (!mz_zip_reader_file_stat(&impl_->zip, i, &st)) {
            continue;
        }
        const auto name = sanitizeEntryName(st.m_filename);
        if (!name) {
            if (error) {
                *error = std::string("unsafe entry in the payload: ") + st.m_filename;
            }
            return false;
        }
        ZipEntry e;
        e.index = i;
        e.name = *name;
        e.size = st.m_uncomp_size;
        e.isDirectory = mz_zip_reader_is_file_a_directory(&impl_->zip, i) == MZ_TRUE || e.name.back() == '/';
        if (e.isDirectory && e.name.back() != '/') {
            e.name += '/';
        }
        entries_.push_back(std::move(e));
    }
    return true;
}

namespace {
size_t writeToStream(void* opaque, mz_uint64 /*offset*/, const void* buf, size_t n)
{
    auto* out = static_cast<std::ofstream*>(opaque);
    out->write(static_cast<const char*>(buf), static_cast<std::streamsize>(n));
    return out->good() ? n : 0;
}
} // namespace

bool ZipArchive::extract(const ZipEntry& entry, const fs::path& destination, std::string* error)
{
    std::error_code ec;
    if (destination.has_parent_path()) {
        fs::create_directories(destination.parent_path(), ec);
    }
    std::ofstream out(destination, std::ios::binary | std::ios::trunc);
    if (!out) {
        if (error) {
            *error = "cannot write " + wideToUtf8(destination.wstring());
        }
        return false;
    }
    const bool ok = mz_zip_reader_extract_to_callback(&impl_->zip, entry.index, writeToStream, &out, 0) == MZ_TRUE;
    out.flush();
    if (!ok || !out) {
        if (error) {
            *error = "cannot extract " + entry.name + " to " + wideToUtf8(destination.wstring());
        }
        out.close();
        fs::remove(destination, ec);
        return false;
    }
    return true;
}

} // namespace rbsetup
