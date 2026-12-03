#pragma once
// Image helpers on top of WIC (part of Windows, no external libraries): decode an embedded PNG, scale it with high
// quality into a premultiplied 32-bit DIB section (for AlphaBlend), and save a bitmap as PNG.
#include <windows.h>

#include <cstdint>
#include <string>
#include <vector>

namespace rbsetup::ui {

class Image {
public:
    // Decodes the PNG stored as RCDATA resource `id` of this module.
    bool loadResource(int id);
    bool valid() const { return width_ > 0 && height_ > 0; }
    int width() const { return width_; }
    int height() const { return height_; }
    // New 32-bit premultiplied DIB section of the given size (Fant scaling); the caller owns it. nullptr on failure.
    HBITMAP scaled(int width, int height) const;

private:
    int width_ = 0;
    int height_ = 0;
    std::vector<uint8_t> pixels_; // premultiplied BGRA
};

// Top-down 32-bit DIB section, bits optional.
HBITMAP createDib(int width, int height, void** bits = nullptr);

// Saves a 32-bit DIB section (alpha ignored) as a PNG file.
bool savePng(HBITMAP bitmap, const std::wstring& path);

} // namespace rbsetup::ui
