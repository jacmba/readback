#include "Imaging.h"

#include "resource.h"

#include <wincodec.h>

#include <cstring>

namespace rbsetup::ui {

namespace {

template <class T>
class ComPtr {
public:
    ComPtr() = default;
    ComPtr(const ComPtr&) = delete;
    ComPtr& operator=(const ComPtr&) = delete;
    ~ComPtr() { reset(); }
    void reset()
    {
        if (p_) {
            p_->Release();
            p_ = nullptr;
        }
    }
    T** put()
    {
        reset();
        return &p_;
    }
    T* get() const { return p_; }
    T* operator->() const { return p_; }

private:
    T* p_ = nullptr;
};

bool createFactory(ComPtr<IWICImagingFactory>& factory)
{
    return SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(factory.put())));
}

} // namespace

HBITMAP createDib(int width, int height, void** bits)
{
    BITMAPINFO bi{};
    bi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    bi.bmiHeader.biWidth = width;
    bi.bmiHeader.biHeight = -height;
    bi.bmiHeader.biPlanes = 1;
    bi.bmiHeader.biBitCount = 32;
    bi.bmiHeader.biCompression = BI_RGB;
    void* local = nullptr;
    return CreateDIBSection(nullptr, &bi, DIB_RGB_COLORS, bits ? bits : &local, nullptr, 0);
}

bool Image::loadResource(int id)
{
    const HRSRC res = FindResourceW(nullptr, MAKEINTRESOURCEW(id), RT_RCDATA);
    if (!res) {
        return false;
    }
    const HGLOBAL loaded = LoadResource(nullptr, res);
    const void* data = loaded ? LockResource(loaded) : nullptr;
    const DWORD size = SizeofResource(nullptr, res);
    if (!data || size == 0) {
        return false;
    }
    ComPtr<IWICImagingFactory> factory;
    ComPtr<IWICStream> stream;
    ComPtr<IWICBitmapDecoder> decoder;
    ComPtr<IWICBitmapFrameDecode> frame;
    ComPtr<IWICFormatConverter> converter;
    if (!createFactory(factory) || FAILED(factory->CreateStream(stream.put())) ||
        FAILED(stream->InitializeFromMemory(const_cast<BYTE*>(static_cast<const BYTE*>(data)), size)) ||
        FAILED(factory->CreateDecoderFromStream(stream.get(), nullptr, WICDecodeMetadataCacheOnDemand, decoder.put())) ||
        FAILED(decoder->GetFrame(0, frame.put())) || FAILED(factory->CreateFormatConverter(converter.put())) ||
        FAILED(converter->Initialize(frame.get(), GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone, nullptr, 0.0,
                                     WICBitmapPaletteTypeCustom))) {
        return false;
    }
    UINT w = 0;
    UINT h = 0;
    if (FAILED(converter->GetSize(&w, &h)) || w == 0 || h == 0) {
        return false;
    }
    std::vector<uint8_t> px(static_cast<size_t>(w) * h * 4);
    if (FAILED(converter->CopyPixels(nullptr, w * 4, static_cast<UINT>(px.size()), px.data()))) {
        return false;
    }
    width_ = static_cast<int>(w);
    height_ = static_cast<int>(h);
    pixels_ = std::move(px);
    return true;
}

HBITMAP Image::scaled(int width, int height) const
{
    if (!valid() || width <= 0 || height <= 0) {
        return nullptr;
    }
    void* bits = nullptr;
    HBITMAP dib = createDib(width, height, &bits);
    if (!dib) {
        return nullptr;
    }
    bool ok = false;
    if (width == width_ && height == height_) {
        std::memcpy(bits, pixels_.data(), pixels_.size());
        ok = true;
    } else {
        ComPtr<IWICImagingFactory> factory;
        ComPtr<IWICBitmap> source;
        ComPtr<IWICBitmapScaler> scaler;
        ok = createFactory(factory) &&
             SUCCEEDED(factory->CreateBitmapFromMemory(static_cast<UINT>(width_), static_cast<UINT>(height_),
                                                       GUID_WICPixelFormat32bppPBGRA, static_cast<UINT>(width_) * 4,
                                                       static_cast<UINT>(pixels_.size()), const_cast<BYTE*>(pixels_.data()),
                                                       source.put())) &&
             SUCCEEDED(factory->CreateBitmapScaler(scaler.put())) &&
             SUCCEEDED(scaler->Initialize(source.get(), static_cast<UINT>(width), static_cast<UINT>(height),
                                          WICBitmapInterpolationModeFant)) &&
             SUCCEEDED(scaler->CopyPixels(nullptr, static_cast<UINT>(width) * 4, static_cast<UINT>(width) * static_cast<UINT>(height) * 4,
                                          static_cast<BYTE*>(bits)));
    }
    if (!ok) {
        DeleteObject(dib);
        return nullptr;
    }
    return dib;
}

bool savePng(HBITMAP bitmap, const std::wstring& path)
{
    BITMAP bm{};
    if (!GetObjectW(bitmap, sizeof(bm), &bm) || !bm.bmBits || bm.bmBitsPixel != 32) {
        return false;
    }
    ComPtr<IWICImagingFactory> factory;
    ComPtr<IWICBitmap> source;
    ComPtr<IWICFormatConverter> converter;
    ComPtr<IWICStream> stream;
    ComPtr<IWICBitmapEncoder> encoder;
    ComPtr<IWICBitmapFrameEncode> frame;
    ComPtr<IPropertyBag2> props;
    if (!createFactory(factory) ||
        FAILED(factory->CreateBitmapFromMemory(static_cast<UINT>(bm.bmWidth), static_cast<UINT>(bm.bmHeight),
                                               GUID_WICPixelFormat32bppBGR, static_cast<UINT>(bm.bmWidthBytes),
                                               static_cast<UINT>(bm.bmWidthBytes) * static_cast<UINT>(bm.bmHeight),
                                               static_cast<BYTE*>(bm.bmBits), source.put())) ||
        FAILED(factory->CreateFormatConverter(converter.put())) ||
        FAILED(converter->Initialize(source.get(), GUID_WICPixelFormat24bppBGR, WICBitmapDitherTypeNone, nullptr, 0.0,
                                     WICBitmapPaletteTypeCustom)) ||
        FAILED(factory->CreateStream(stream.put())) || FAILED(stream->InitializeFromFilename(path.c_str(), GENERIC_WRITE)) ||
        FAILED(factory->CreateEncoder(GUID_ContainerFormatPng, nullptr, encoder.put())) ||
        FAILED(encoder->Initialize(stream.get(), WICBitmapEncoderNoCache)) ||
        FAILED(encoder->CreateNewFrame(frame.put(), props.put())) || FAILED(frame->Initialize(props.get())) ||
        FAILED(frame->SetSize(static_cast<UINT>(bm.bmWidth), static_cast<UINT>(bm.bmHeight)))) {
        return false;
    }
    WICPixelFormatGUID format = GUID_WICPixelFormat24bppBGR;
    return SUCCEEDED(frame->SetPixelFormat(&format)) && SUCCEEDED(frame->WriteSource(converter.get(), nullptr)) &&
           SUCCEEDED(frame->Commit()) && SUCCEEDED(encoder->Commit());
}

} // namespace rbsetup::ui
