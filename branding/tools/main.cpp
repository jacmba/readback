// Brand asset tool: SVG -> PNG / ICO and image convert/crop/resize (no external downloads).
//   brandtool png   <in.svg> <out.png> <size>
//   brandtool ico   <out.ico> <small.svg> <full.svg>        (16,20,24,32,40,48,64,128,256; small SVG up to 32 px)
//   brandtool image <in> <out> [crop=x:y:w:h] [resize=WxH] [darken=0..1] [gradient=leftPercent:alphaPercent]
// Image options are applied in the order given. Reads webp through Qt's qwebp plugin.
#include <QBuffer>
#include <QByteArray>
#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QGuiApplication>
#include <QImage>
#include <QLinearGradient>
#include <QPainter>
#include <QRegularExpression>
#include <QStringList>
#include <QSvgRenderer>
#include <cstdio>

static QImage renderSvg(const QString& path, int size) {
    QSvgRenderer r(path);
    if (!r.isValid()) { std::fprintf(stderr, "cannot load svg %s\n", qPrintable(path)); return {}; }
    QImage img(size, size, QImage::Format_ARGB32);
    img.fill(Qt::transparent);
    QPainter p(&img);
    p.setRenderHints(QPainter::Antialiasing | QPainter::SmoothPixmapTransform);
    r.render(&p, QRectF(0, 0, size, size));
    p.end();
    return img;
}

static QByteArray pngBytes(const QImage& img) {
    QByteArray b; QBuffer buf(&b); buf.open(QIODevice::WriteOnly);
    img.save(&buf, "PNG");
    return b;
}

static void le16(QByteArray& b, quint16 v) { b.append(char(v & 0xFF)); b.append(char(v >> 8)); }
static void le32(QByteArray& b, quint32 v) { le16(b, v & 0xFFFF); le16(b, v >> 16); }

static int writeIco(const QString& out, const QString& small, const QString& full) {
    const int sizes[] = {16, 20, 24, 32, 40, 48, 64, 128, 256};
    QList<QByteArray> data;
    for (int s : sizes) {
        QImage img = renderSvg(s <= 32 ? small : full, s);
        if (img.isNull()) return 1;
        data << pngBytes(img);
    }
    const int n = int(data.size());
    QByteArray b;
    le16(b, 0); le16(b, 1); le16(b, quint16(n));
    quint32 offset = 6 + 16 * n;
    for (int i = 0; i < n; ++i) {
        b.append(char(sizes[i] == 256 ? 0 : sizes[i]));
        b.append(char(sizes[i] == 256 ? 0 : sizes[i]));
        b.append(char(0)); b.append(char(0));
        le16(b, 1); le16(b, 32);
        le32(b, quint32(data[i].size()));
        le32(b, offset);
        offset += quint32(data[i].size());
    }
    for (const auto& d : data) b.append(d);
    QFile f(out);
    if (!f.open(QIODevice::WriteOnly)) { std::fprintf(stderr, "cannot write %s\n", qPrintable(out)); return 1; }
    f.write(b);
    return 0;
}

static int imageOp(const QString& in, const QString& out, const QStringList& ops) {
    QImage img(in);
    if (img.isNull()) { std::fprintf(stderr, "cannot read %s (qwebp plugin?)\n", qPrintable(in)); return 1; }
    img = img.convertToFormat(QImage::Format_ARGB32);
    for (const QString& op : ops) {
        const QString key = op.section('=', 0, 0);
        const QStringList v = op.section('=', 1).split(QRegularExpression("[,x:]"));
        if (key == "crop" && v.size() == 4) {
            img = img.copy(v[0].toInt(), v[1].toInt(), v[2].toInt(), v[3].toInt());
        } else if (key == "resize" && v.size() == 2) {
            img = img.scaled(v[0].toInt(), v[1].toInt(), Qt::IgnoreAspectRatio, Qt::SmoothTransformation);
        } else if (key == "darken" && v.size() == 1) {
            QPainter p(&img);
            p.fillRect(img.rect(), QColor(11, 15, 20, int(255 * v[0].toDouble())));
        } else if (key == "gradient" && v.size() == 2) {
            QPainter p(&img);
            const double w = img.width() * v[0].toDouble() / 100.0;
            QLinearGradient g(0, 0, w, 0);
            g.setColorAt(0, QColor(11, 15, 20, int(255 * v[1].toDouble() / 100.0)));
            g.setColorAt(1, QColor(11, 15, 20, 0));
            p.fillRect(QRectF(0, 0, w, img.height()), g);
        } else {
            std::fprintf(stderr, "bad option %s\n", qPrintable(op)); return 1;
        }
    }
    if (!img.save(out)) { std::fprintf(stderr, "cannot write %s\n", qPrintable(out)); return 1; }
    return 0;
}

int main(int argc, char** argv) {
    qputenv("QT_QPA_PLATFORM", "offscreen");
    QGuiApplication app(argc, argv);
    QCoreApplication::addLibraryPath("C:/Qt/6.8.1/msvc2022_64/plugins");
    QCoreApplication::addLibraryPath("C:/Qt/6.8.1/msvc2022_64/plugins/imageformats");
    const QStringList a = QCoreApplication::arguments();
    if (a.size() >= 5 && a[1] == "png") {
        QImage img = renderSvg(a[2], a[4].toInt());
        return (img.isNull() || !img.save(a[3])) ? 1 : 0;
    }
    if (a.size() == 5 && a[1] == "ico") return writeIco(a[2], a[3], a[4]);
    if (a.size() >= 4 && a[1] == "image") return imageOp(a[2], a[3], a.mid(4));
    std::fprintf(stderr, "usage: brandtool png|ico|image ... (see main.cpp)\n");
    return 2;
}
