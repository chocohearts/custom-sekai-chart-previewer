#include "SusToJson.hpp"

#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cctype>
#include <charconv>
#include <iomanip>
#include <limits>
#include <map>
#include <memory>
#include <regex>
#include <sstream>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace susjson {
namespace {

constexpr float DefaultBpm = 120.0f;
constexpr float DefaultTimeSignature = 4.0f;
constexpr float DefaultSpeedRatio = 1.0f;
constexpr float DefaultSeVolume = 1.0f;
constexpr int DefaultTicksPerBeat = 480;
constexpr int LaneMaxIndex = 11;
constexpr int TicksPerBar = 1920;

enum class NoteCategory {
    Normal = 0,
    Long = 1,
    Connection = 2,
    Flick = 3,
    Friction = 4,
    FrictionHide = 5,
    FrictionLong = 6,
    FrictionHideLong = 7,
    FrictionFlick = 8,
    Guide = 9,
    GuideEnd = 10,
    GuideHidden = 11,
    Combo = 12,
    Hidden = 13,
    Skip = 14,
    Error = 15
};

enum class NoteType {
    Default = 0,
    Critical = 1
};

enum class NoteDirection {
    Default = 0,
    Left = 1,
    Right = 2
};

enum class NoteLineType {
    Linear = 0,
    EaseOut = 1,
    EaseIn = 2
};

enum class NoteBaseType {
    Base = 0,
    Normal = 1,
    Long = 2,
    Flick = 3,
    FrictionFlick = 4,
    Connection = 5,
    HiddenConnection = 6,
    LongHoldCombo = 7,
    FrictionLong = 8,
    FrictionHideLong = 9,
    Guide = 10,
    Friction = 11,
    FrictionHide = 12,
    GuideEnd = 13,
    GuideHiddenConnection = 14
};

enum class ScoreEventType {
    BPM = 0,
    HighSpeed = 1,
    SeVolume = 2,
    TimeSignature = 3
};

enum class ImportEventType {
    Skill = 0,
    FeverBegin = 1,
    FeverStart = 2
};

enum class InternalNoteKind {
    Normal,
    Long,
    Flick,
    FrictionFlick,
    Connection,
    HiddenConnection,
    FrictionLong,
    FrictionHideLong,
    Guide,
    Friction,
    FrictionHide,
    GuideEnd,
    GuideHiddenConnection,
    LongHoldCombo
};

struct MusicScoreInfo {
    int bar = 0;
    float barProgress = 0.0f;
    float time = 0.0f;
    float bpm = DefaultBpm;
    float timeSignature = DefaultTimeSignature;
    float speedRatio = DefaultSpeedRatio;
    float seVolume = DefaultSeVolume;
};

struct TimeSignatureInfo {
    float timeSignature = DefaultTimeSignature;
    int startBarIndex = 0;
};

struct BpmInfo {
    float bpm = DefaultBpm;
    int bar = 0;
    float barProgress = 0.0f;
};

struct TimedRatioInfo {
    int barIndex = 0;
    int tickOffset = 0;
    float value = 1.0f;
};

struct ImportEventInfo {
    int bar = 0;
    float barProgress = 0.0f;
    ImportEventType eventType = ImportEventType::Skill;
};

struct NoteInfo {
    int bar = 0;
    float barProgress = 0.0f;
    int lane = 0;
    int width = 0;
    int longNo = -1;
    NoteCategory category = NoteCategory::Normal;
    NoteType type = NoteType::Default;
    NoteDirection direction = NoteDirection::Default;
    NoteLineType lineType = NoteLineType::Linear;
    bool isSkip = false;
    float speedRatio = DefaultSpeedRatio;

    void Update(NoteCategory newCategory, NoteType newType, NoteDirection newDirection,
        NoteLineType newLineType, float newSpeedRatio, int newLongNo) {
        if (newCategory != NoteCategory::Normal) {
            if (newCategory == NoteCategory::Long && category == NoteCategory::Friction) {
                category = NoteCategory::FrictionLong;
            } else if (newCategory == NoteCategory::Flick && category == NoteCategory::Friction) {
                category = NoteCategory::FrictionFlick;
            } else if (newCategory == NoteCategory::Long && category == NoteCategory::FrictionHide) {
                category = NoteCategory::FrictionHideLong;
            } else {
                category = newCategory;
            }
        }
        if (newType != NoteType::Default) {
            type = newType;
        }
        if (newDirection != NoteDirection::Default) {
            direction = newDirection;
        }
        if (newLineType != NoteLineType::Linear) {
            lineType = newLineType;
        }
        if (newSpeedRatio != DefaultSpeedRatio) {
            speedRatio = newSpeedRatio;
        }
        if (newLongNo != -1) {
            longNo = newLongNo;
        }
    }
};

struct NoteNode {
    MusicScoreInfo info;
    int sourceId = 0;
    int laneStart = 0;
    int laneEnd = 0;
    float laneStartF = 0.0f;
    float laneEndF = 0.0f;
    NoteCategory category = NoteCategory::Normal;
    NoteType type = NoteType::Default;
    NoteDirection direction = NoteDirection::Default;
    NoteLineType lineType = NoteLineType::Linear;
    InternalNoteKind kind = InternalNoteKind::Normal;
    bool isSkip = false;
    bool hasJudgment = true;
    float speedRatio = DefaultSpeedRatio;
    NoteNode* parent = nullptr;
    NoteNode* child = nullptr;
    std::vector<NoteNode*> noteList;
    std::vector<NoteNode*> viewNoteList;
};

struct MusicScore {
    std::vector<MusicScoreInfo> infos;
    std::vector<NoteNode*> roots;
    std::vector<std::unique_ptr<NoteNode>> nodes;
};

struct MakerEvent {
    int id = 0;
    ScoreEventType eventType = ScoreEventType::BPM;
    std::int64_t ticks = 0;
    bool changeIsString = false;
    std::string changeString;
    float changeFloat = 0.0f;
};

struct MakerNote {
    int id = 0;
    std::int64_t ticks = 0;
    int laneStart = 0;
    int laneEnd = 0;
    NoteCategory category = NoteCategory::Normal;
    NoteType type = NoteType::Default;
    float speedRatio = DefaultSpeedRatio;
    NoteLineType noteLineType = NoteLineType::Linear;
    NoteBaseType noteBaseType = NoteBaseType::Normal;
    int previousConnectionId = -1;
    int nextConnectionId = -1;
    NoteDirection direction = NoteDirection::Default;
    bool isSkip = false;
};

struct MakerData {
    std::vector<MakerEvent> events;
    std::vector<MakerNote> notes;
    std::int64_t musicScoreTicksMax = 0;
};

static bool Approximately(float a, float b) {
    return std::fabs(a - b) <= std::max(1e-6f * std::max(std::fabs(a), std::fabs(b)),
        1.121039e-44f * 8.0f);
}

static float Clamp01(float value) {
    if (value <= 0.0f || std::isnan(value)) {
        return 0.0f;
    }
    return value >= 1.0f ? 1.0f : value;
}

static float Clamp(float value, float minValue, float maxValue) {
    return std::min(std::max(value, minValue), maxValue);
}

static float F32(float value) {
    volatile float rounded = value;
    return rounded;
}

static int FloorToInt(float value) {
    return static_cast<int>(std::floor(value));
}

static int CeilToInt(float value) {
    return static_cast<int>(std::ceil(value));
}

static std::int64_t RoundToInt64(double value) {
    return static_cast<std::int64_t>(std::nearbyint(value));
}

static bool IsSusChar(char c) {
    c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z');
}

static int ParseSusDigit(char c) {
    c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    if (c >= '0' && c <= '9') {
        return c - '0';
    }
    if (c >= 'a' && c <= 'z') {
        return c - 'a' + 10;
    }
    return -1;
}

static int ParseInt(const std::string& value, int defaultValue) {
    int result = 0;
    const char* begin = value.data();
    const char* end = begin + value.size();
    const auto parsed = std::from_chars(begin, end, result, 10);
    if (parsed.ec != std::errc() || parsed.ptr != end) {
        return defaultValue;
    }
    return result;
}

static int ParseBase36Int(const std::string& value, int defaultValue) {
    int result = 0;
    if (value.empty()) {
        return defaultValue;
    }
    for (char c : value) {
        const int digit = ParseSusDigit(c);
        if (digit < 0 || result > (std::numeric_limits<int>::max() - digit) / 36) {
            return defaultValue;
        }
        result = result * 36 + digit;
    }
    return result;
}

static float ParseFloat(std::string value, float defaultValue) {
    value.erase(value.begin(), std::find_if(value.begin(), value.end(), [](unsigned char c) {
        return !std::isspace(c);
    }));
    value.erase(std::find_if(value.rbegin(), value.rend(), [](unsigned char c) {
        return !std::isspace(c);
    }).base(), value.end());
    if (value.empty()) {
        return defaultValue;
    }
    char* end = nullptr;
    errno = 0;
    const float result = std::strtof(value.c_str(), &end);
    if (errno == ERANGE || end == value.c_str() || *end != '\0' || !std::isfinite(result)) {
        return defaultValue;
    }
    return result;
}

static std::string ToLower(std::string value) {
    std::transform(value.begin(), value.end(), value.begin(), [](unsigned char c) {
        return static_cast<char>(std::tolower(c));
    });
    return value;
}

static std::string ToUpper(std::string value) {
    std::transform(value.begin(), value.end(), value.begin(), [](unsigned char c) {
        return static_cast<char>(std::toupper(c));
    });
    return value;
}

static std::string ReplaceAll(std::string value, const std::string& from, const std::string& to) {
    size_t pos = 0;
    while ((pos = value.find(from, pos)) != std::string::npos) {
        value.replace(pos, from.size(), to);
        pos += to.size();
    }
    return value;
}

static bool Contains(const std::string& value, const std::string& needle) {
    return value.find(needle) != std::string::npos;
}

static bool IsGuideCategory(NoteCategory category) {
    return category == NoteCategory::Guide
        || category == NoteCategory::GuideEnd
        || category == NoteCategory::GuideHidden;
}

static int GetNoteLine(const std::string& lineNo) {
    if (lineNo == "2") return 0;
    if (lineNo == "3") return 1;
    if (lineNo == "4") return 2;
    if (lineNo == "5") return 3;
    if (lineNo == "6") return 4;
    if (lineNo == "7") return 5;
    if (lineNo == "8") return 6;
    if (lineNo == "9") return 7;
    if (lineNo == "a") return 8;
    if (lineNo == "b") return 9;
    if (lineNo == "c") return 10;
    if (lineNo == "d") return 11;
    if (lineNo == "f") return 13;
    if (lineNo == "e") return -2;
    return -1;
}

static int GetNoteWidth(const std::string& noteWidth) {
    if (noteWidth == "1") return 1;
    if (noteWidth == "2") return 2;
    if (noteWidth == "3") return 3;
    if (noteWidth == "4") return 4;
    if (noteWidth == "5") return 5;
    if (noteWidth == "6") return 6;
    if (noteWidth == "7") return 7;
    if (noteWidth == "8") return 8;
    if (noteWidth == "9") return 9;
    if (noteWidth == "a") return 10;
    if (noteWidth == "b") return 11;
    if (noteWidth == "c") return 12;
    if (noteWidth == "d") return 13;
    if (noteWidth == "e") return 14;
    return -1;
}

static std::string FormatFloat(float value) {
    if (std::isnan(value) || std::isinf(value)) {
        return "0.0";
    }
    char buffer[64];
    auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
    std::string out;
    if (result.ec == std::errc()) {
        out.assign(buffer, result.ptr);
    } else {
        std::ostringstream oss;
        oss << std::setprecision(std::numeric_limits<float>::max_digits10) << value;
        out = oss.str();
    }
    if (out.find('.') == std::string::npos && out.find('e') == std::string::npos && out.find('E') == std::string::npos) {
        out += ".0";
    }
    return out;
}

static std::string EscapeJson(const std::string& value) {
    std::string out;
    out.reserve(value.size() + 2);
    for (char c : value) {
        switch (c) {
        case '\\': out += "\\\\"; break;
        case '"': out += "\\\""; break;
        case '\b': out += "\\b"; break;
        case '\f': out += "\\f"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default:
            if (static_cast<unsigned char>(c) < 0x20) {
                std::ostringstream oss;
                oss << "\\u" << std::hex << std::setw(4) << std::setfill('0') << static_cast<int>(static_cast<unsigned char>(c));
                out += oss.str();
            } else {
                out += c;
            }
            break;
        }
    }
    return out;
}

class JsonWriter {
public:
    void Raw(const std::string& value) { out_ << value; }
    void String(const std::string& value) { out_ << '"' << EscapeJson(value) << '"'; }
    void Int(std::int64_t value) { out_ << value; }
    void Float(float value) { out_ << FormatFloat(value); }
    void Bool(bool value) { out_ << (value ? "true" : "false"); }
    std::string Take() const { return out_.str(); }

private:
    std::ostringstream out_;
};

static int NextJsonId(int& idCounter) {
    return idCounter++;
}

static int CompareFloat(float left, float right) {
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
}

static void SwapIfGreater(std::vector<NoteNode*>& values, int a, int b) {
    if (a != b && CompareFloat(values[a]->info.time, values[b]->info.time) > 0) {
        std::swap(values[a], values[b]);
    }
}

static void DotNetInsertionSort(std::vector<NoteNode*>& values, int lo, int hi) {
    for (int i = lo; i < hi; ++i) {
        NoteNode* t = values[i + 1];
        int j = i;
        while (j >= lo && CompareFloat(t->info.time, values[j]->info.time) < 0) {
            values[j + 1] = values[j];
            --j;
        }
        values[j + 1] = t;
    }
}

static void DotNetDownHeap(std::vector<NoteNode*>& values, int i, int n, int lo) {
    NoteNode* d = values[lo + i - 1];
    while (i <= n / 2) {
        int child = 2 * i;
        if (child < n && CompareFloat(values[lo + child - 1]->info.time, values[lo + child]->info.time) < 0) {
            ++child;
        }
        if (CompareFloat(d->info.time, values[lo + child - 1]->info.time) >= 0) {
            break;
        }
        values[lo + i - 1] = values[lo + child - 1];
        i = child;
    }
    values[lo + i - 1] = d;
}

static void DotNetHeapSort(std::vector<NoteNode*>& values, int lo, int hi) {
    int n = hi - lo + 1;
    for (int i = n / 2; i >= 1; --i) {
        DotNetDownHeap(values, i, n, lo);
    }
    for (int i = n; i > 1; --i) {
        std::swap(values[lo], values[lo + i - 1]);
        DotNetDownHeap(values, 1, i - 1, lo);
    }
}

static int DotNetPickPivotAndPartition(std::vector<NoteNode*>& values, int lo, int hi) {
    int middle = lo + ((hi - lo) >> 1);
    SwapIfGreater(values, lo, middle);
    SwapIfGreater(values, lo, hi);
    SwapIfGreater(values, middle, hi);

    NoteNode* pivot = values[middle];
    std::swap(values[middle], values[hi - 1]);
    int left = lo;
    int right = hi - 1;
    while (left < right) {
        while (CompareFloat(values[++left]->info.time, pivot->info.time) < 0) {
        }
        while (CompareFloat(pivot->info.time, values[--right]->info.time) < 0) {
        }
        if (left >= right) {
            break;
        }
        std::swap(values[left], values[right]);
    }
    if (left != hi - 1) {
        std::swap(values[left], values[hi - 1]);
    }
    return left;
}

static void DotNetIntroSort(std::vector<NoteNode*>& values, int lo, int hi, int depthLimit) {
    while (hi > lo) {
        int partitionSize = hi - lo + 1;
        if (partitionSize <= 16) {
            if (partitionSize == 1) {
                return;
            }
            if (partitionSize == 2) {
                SwapIfGreater(values, lo, hi);
                return;
            }
            if (partitionSize == 3) {
                SwapIfGreater(values, lo, hi - 1);
                SwapIfGreater(values, lo, hi);
                SwapIfGreater(values, hi - 1, hi);
                return;
            }
            DotNetInsertionSort(values, lo, hi);
            return;
        }
        if (depthLimit == 0) {
            DotNetHeapSort(values, lo, hi);
            return;
        }
        --depthLimit;
        int p = DotNetPickPivotAndPartition(values, lo, hi);
        DotNetIntroSort(values, p + 1, hi, depthLimit);
        hi = p - 1;
    }
}

static void DotNetSortByTime(std::vector<NoteNode*>& values) {
    if (values.size() <= 1) {
        return;
    }
    int depthLimit = 0;
    std::size_t n = values.size();
    while (n > 1) {
        ++depthLimit;
        n >>= 1;
    }
    depthLimit = 2 * (depthLimit + 1);
    DotNetIntroSort(values, 0, static_cast<int>(values.size()) - 1, depthLimit);
}

struct TimedLaneNotes {
    std::vector<NoteInfo> notes;
    std::unordered_map<int, std::size_t> indexByLane;

    NoteInfo* Find(int lane) {
        auto it = indexByLane.find(lane);
        return it == indexByLane.end() ? nullptr : &notes[it->second];
    }

    void AddOrUpdate(const NoteInfo& note) {
        auto it = indexByLane.find(note.lane);
        if (it == indexByLane.end()) {
            indexByLane[note.lane] = notes.size();
            notes.push_back(note);
            return;
        }
        notes[it->second].Update(note.category, note.type, note.direction, note.lineType, note.speedRatio, note.longNo);
    }
};

struct Converter {
    explicit Converter(ConvertOptions optionsIn)
        : options(std::move(optionsIn)) {
        Reset();
    }

    ConvertOptions options;
    std::map<float, TimedLaneNotes> noteInfoDict;
    std::map<float, TimedLaneNotes> guideInfoDict;
    std::map<float, std::vector<ImportEventInfo>> eventInfoDict;
    int ticksPerBeat = DefaultTicksPerBeat;
    std::vector<TimeSignatureInfo> timeSignatures;
    std::unordered_map<std::string, float> bpmMap;
    std::vector<BpmInfo> bpmInfos;
    std::vector<TimedRatioInfo> highSpeedInfos;
    std::vector<TimedRatioInfo> volumeInfos;
    std::unordered_map<int, NoteNode*> tmpLong;
    std::unordered_map<int, NoteNode*> tmpGuide;

    MusicScore Convert(const std::string& text) {
        Reset();
        Load(text);
        MusicScore score;
        score.infos = ConvertMusicEventList();
        ConvertMusicScoreNoteList(score);
        ResettingNotes(score);
        DotNetSortByTime(score.roots);
        return score;
    }

    void Reset() {
        noteInfoDict.clear();
        guideInfoDict.clear();
        eventInfoDict.clear();
        ticksPerBeat = DefaultTicksPerBeat;
        timeSignatures.clear();
        bpmMap.clear();
        bpmInfos.clear();
        highSpeedInfos.clear();
        volumeInfos.clear();
        tmpLong.clear();
        tmpGuide.clear();
    }

    void Load(const std::string& text) {
        std::istringstream input(text);
        std::string line;
        while (std::getline(input, line)) {
            if (!line.empty() && line.back() == '\r') {
                line.pop_back();
            }
            bool white = std::all_of(line.begin(), line.end(), [](unsigned char c) { return std::isspace(c); });
            if (white) {
                continue;
            }
            if (!LeadHeader(line)) {
                LoadEvent(line);
            }
        }
    }

    bool LeadHeader(const std::string& line) {
        static const std::regex ticksRegex("^#REQUEST ticks_per_beat (\\d+)");
        static const std::regex bpmRegex("^#BPM([0-9A-Z]{2}):(.+)");
        std::smatch match;

        if (Contains(line, "#REQUEST \"ticks_per_beat")) {
            std::string normalized = ReplaceAll(line, "\"", "");
            if (std::regex_search(normalized, match, ticksRegex)) {
                ticksPerBeat = ParseInt(match[1].str(), ticksPerBeat);
            }
            return false;
        }
        if (Contains(line, "#TIL00")) {
            LoadTimedRatioInfo(line, "#TIL00:", highSpeedInfos, DefaultSpeedRatio);
            return true;
        }
        if (Contains(line, "#VOLUME")) {
            LoadTimedRatioInfo(line, "#VOLUME:", volumeInfos, DefaultSeVolume);
            return true;
        }
        if (Contains(line, "#BPM")) {
            if (std::regex_match(line, match, bpmRegex)) {
                bpmMap[match[1].str()] = ParseFloat(match[2].str(), DefaultBpm);
            }
            return false;
        }
        return false;
    }

    void LoadTimedRatioInfo(const std::string& line, const std::string& prefix,
        std::vector<TimedRatioInfo>& target, float defaultValue) {
        static const std::regex ratioRegex(R"((\d+)'(\d+):([-+]?(?:\d+(?:\.\d*)?|\.\d+))(?:\r|$))");
        std::string normalized = ReplaceAll(line, "\"", "");
        normalized = ReplaceAll(normalized, prefix, "");
        normalized = ReplaceAll(normalized, ",", "\r");
        std::sregex_iterator it(normalized.begin(), normalized.end(), ratioRegex);
        std::sregex_iterator end;
        for (; it != end; ++it) {
            target.push_back({
                ParseInt((*it)[1].str(), 0),
                ParseInt((*it)[2].str(), 0),
                ParseFloat((*it)[3].str(), defaultValue)
            });
        }
    }

    void LoadEvent(const std::string& line) {
        const std::size_t colon = line.find(':');
        if (line.empty() || line[0] != '#' || colon == std::string::npos || colon + 1 >= line.size()) {
            return;
        }
        const std::string header = line.substr(1, colon - 1);
        const std::string measure = header.substr(0, std::min<std::size_t>(3, header.size()));
        const bool validMeasure = measure.size() == 3 && std::all_of(measure.begin(), measure.end(), [](unsigned char c) {
            return c >= '0' && c <= '9';
        });
        const auto isLowerSusChar = [](char c) {
            return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z');
        };
        if (!validMeasure) {
            return;
        }

        if (header.size() == 5 && isLowerSusChar(header[3]) && isLowerSusChar(header[4])) {
            int eventBar = ParseInt(measure, 0);
            std::string eventType = header.substr(3, 2);
            std::string data = ReplaceAll(line.substr(colon + 1), "\t", "");
            bool skipEventDataWithSpeedRatio = Contains(data, ",") && (eventType == "02" || eventType == "08");
            if (!skipEventDataWithSpeedRatio && eventType == "02") {
                CreateTimeSignatureEventBarData(eventBar, data);
            } else if (!skipEventDataWithSpeedRatio && eventType == "08") {
                auto parsed = ParseNoteValues(data);
                CreateBpmEventBarData(eventBar, parsed.values);
            } else if (!skipEventDataWithSpeedRatio && eventType.size() >= 2) {
                int laneType = ParseSusDigit(eventType[0]);
                int lane = GetNoteLine(eventType.substr(1, 1));
                auto parsed = ParseNoteValues(data);
                CreateNoteBarData(eventBar, laneType, lane, parsed.values, parsed.speedRatios, -1);
            }
        }
        if (header.size() == 6 && header[3] >= '0' && header[3] <= '9'
            && isLowerSusChar(header[4]) && isLowerSusChar(header[5])) {
            int bar = ParseInt(measure, 0);
            int laneType = ParseSusDigit(header[3]);
            int lane = GetNoteLine(header.substr(4, 1));
            int longNo = ParseBase36Int(header.substr(5, 1), -1);
            auto parsed = ParseNoteValues(ReplaceAll(line.substr(colon + 1), "\t", ""));
            CreateNoteBarData(bar, laneType, lane, parsed.values, parsed.speedRatios, longNo);
        }
    }

    struct ParsedValues {
        std::vector<std::string> values;
        std::vector<float> speedRatios;
        bool hasSpeedRatios = false;
    };

    ParsedValues ParseNoteValues(const std::string& data) {
        ParsedValues parsed;
        if (data.empty()) {
            parsed.hasSpeedRatios = true;
            return parsed;
        }
        if (Contains(data, ",")) {
            static const std::regex speedRegex("([0-9a-z]{2}),(-*[0-9]+.?[0-9]*) ");
            std::sregex_iterator it(data.begin(), data.end(), speedRegex);
            std::sregex_iterator end;
            for (; it != end; ++it) {
                parsed.values.push_back(ToLower((*it)[1].str()));
                parsed.speedRatios.push_back(ParseFloat((*it)[2].str(), DefaultSpeedRatio));
            }
            parsed.hasSpeedRatios = true;
            return parsed;
        }
        for (std::size_t i = 0; i < data.size();) {
            while (i < data.size() && std::isspace(static_cast<unsigned char>(data[i]))) {
                ++i;
            }
            if (i + 1 >= data.size() || !IsSusChar(data[i]) || !IsSusChar(data[i + 1])) {
                ++i;
                continue;
            }
            parsed.values.push_back(ToLower(data.substr(i, 2)));
            i += 2;
        }
        parsed.hasSpeedRatios = false;
        return parsed;
    }

    void CreateTimeSignatureEventBarData(int bar, const std::string& data) {
        bool white = std::all_of(data.begin(), data.end(), [](unsigned char c) { return std::isspace(c); });
        if (!white) {
            timeSignatures.push_back({ ParseFloat(data, DefaultTimeSignature), bar });
        }
    }

    void CreateBpmEventBarData(int bar, const std::vector<std::string>& values) {
        if (values.empty()) {
            return;
        }
        for (std::size_t i = 0; i < values.size(); ++i) {
            const std::string& value = values[i];
            if (value == "00") {
                continue;
            }
            auto upper = ToUpper(value);
            auto it = bpmMap.find(upper);
            if (it == bpmMap.end()) {
                it = bpmMap.find(value);
            }
            if (it != bpmMap.end()) {
                bpmInfos.push_back({ it->second, bar, static_cast<float>(i) / static_cast<float>(values.size()) });
            }
        }
    }

    void CreateNoteBarData(int bar, int laneType, int lane, const std::vector<std::string>& values,
        const std::vector<float>& speedRatios, int longNo) {
        if (values.empty()) {
            return;
        }
        for (std::size_t i = 0; i < values.size(); ++i) {
            const std::string& value = values[i];
            if (value.empty() || value == "00") {
                continue;
            }
            int noteCode = ParseSusDigit(value[0]);
            int width = value.size() > 1 ? GetNoteWidth(value.substr(1, 1)) : -1;
            float barProgress = static_cast<float>(i) / static_cast<float>(values.size());
            float speedRatio = i < speedRatios.size() ? speedRatios[i] : DefaultSpeedRatio;

            if (lane == 13 && laneType == 1) {
                if (noteCode == 1) {
                    AddEventInfo(bar, barProgress, ImportEventType::FeverBegin);
                } else if (noteCode == 2) {
                    AddEventInfo(bar, barProgress, ImportEventType::FeverStart);
                }
                continue;
            }

            if (longNo == -1 && laneType == 1) {
                switch (noteCode) {
                case 1: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Normal, speedRatio); break;
                case 2: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Normal, speedRatio, NoteType::Critical); break;
                case 3: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Skip, speedRatio); break;
                case 4: AddEventInfo(bar, barProgress, ImportEventType::Skill); break;
                case 5: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Friction, speedRatio); break;
                case 6: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Friction, speedRatio, NoteType::Critical); break;
                case 7: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::FrictionHide, speedRatio); break;
                case 8: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::FrictionHide, speedRatio, NoteType::Critical); break;
                default: break;
                }
            } else if (longNo == -1 && laneType == 5) {
                switch (noteCode) {
                case 1: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Flick, speedRatio); break;
                case 2: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Normal, speedRatio, NoteType::Default, NoteDirection::Default, NoteLineType::EaseIn); break;
                case 3: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Flick, speedRatio, NoteType::Default, NoteDirection::Left); break;
                case 4: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Flick, speedRatio, NoteType::Default, NoteDirection::Right); break;
                case 5:
                case 6:
                    AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Normal, speedRatio, NoteType::Default, NoteDirection::Default, NoteLineType::EaseOut);
                    break;
                default: break;
                }
            } else if (longNo != -1 && laneType == 3) {
                switch (noteCode) {
                case 1: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Long, speedRatio, NoteType::Default, NoteDirection::Default, NoteLineType::Linear, longNo); break;
                case 2: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Normal, speedRatio, NoteType::Default, NoteDirection::Default, NoteLineType::Linear, longNo); break;
                case 3: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Connection, speedRatio, NoteType::Default, NoteDirection::Default, NoteLineType::Linear, longNo); break;
                case 5: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Hidden, speedRatio, NoteType::Default, NoteDirection::Default, NoteLineType::Linear, longNo); break;
                default: break;
                }
            } else if (longNo != -1 && laneType == 9) {
                switch (noteCode) {
                case 1: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::Guide, speedRatio, NoteType::Default, NoteDirection::Default, NoteLineType::Linear, longNo); break;
                case 2: AddNoteInfo(bar, barProgress, lane, width, NoteCategory::GuideEnd, speedRatio, NoteType::Default, NoteDirection::Default, NoteLineType::Linear, longNo); break;
                case 3:
                case 5:
                    AddNoteInfo(bar, barProgress, lane, width, NoteCategory::GuideHidden, speedRatio, NoteType::Default, NoteDirection::Default, NoteLineType::Linear, longNo);
                    break;
                default: break;
                }
            }
        }
    }

    void AddEventInfo(int bar, float barProgress, ImportEventType eventType) {
        eventInfoDict[bar + barProgress].push_back({ bar, barProgress, eventType });
    }

    void AddNoteInfo(int bar, float barProgress, int lane, int width, NoteCategory category,
        float speedRatio, NoteType type = NoteType::Default,
        NoteDirection direction = NoteDirection::Default,
        NoteLineType lineType = NoteLineType::Linear,
        int longNo = -1) {
        if (width == -1 || lane < 0 || width + lane >= 13) {
            return;
        }
        if (!IsGuideCategory(category)) {
            AddNoteInfoToDictionary(noteInfoDict, bar, barProgress, lane, width, category, speedRatio, type, direction, lineType, longNo);
        }
        AddGuideInfo(bar, barProgress, lane, width, category, speedRatio, type, direction, lineType, longNo);
    }

    void AddGuideInfo(int bar, float barProgress, int lane, int width, NoteCategory category,
        float speedRatio, NoteType type, NoteDirection direction, NoteLineType lineType, int longNo) {
        NoteInfo* inherited = FindNoteInfo(noteInfoDict, bar + barProgress, lane);
        if (inherited != nullptr) {
            if (inherited->type == NoteType::Critical) {
                type = NoteType::Critical;
            } else if (inherited->type != NoteType::Default) {
                type = inherited->type;
            }
            if (inherited->direction != NoteDirection::Default) {
                direction = inherited->direction;
            }
            if (inherited->lineType != NoteLineType::Linear) {
                lineType = inherited->lineType;
            }
        }
        if (IsGuideCategory(category)) {
            AddNoteInfoToDictionary(guideInfoDict, bar, barProgress, lane, width, category, speedRatio, type, direction, lineType, longNo);
            return;
        }
        NoteInfo* guideInfo = FindNoteInfo(guideInfoDict, bar + barProgress, lane);
        if (guideInfo != nullptr) {
            guideInfo->Update(category, type, direction, lineType, speedRatio, longNo);
        }
    }

    void AddNoteInfoToDictionary(std::map<float, TimedLaneNotes>& target, int bar, float barProgress,
        int lane, int width, NoteCategory category, float speedRatio, NoteType type,
        NoteDirection direction, NoteLineType lineType, int longNo) {
        NoteInfo note;
        note.bar = bar;
        note.barProgress = barProgress;
        note.lane = lane;
        note.width = width;
        note.category = category;
        note.type = type;
        note.direction = direction;
        note.lineType = lineType;
        note.speedRatio = speedRatio;
        note.longNo = longNo;
        note.isSkip = category == NoteCategory::Skip;
        target[bar + barProgress].AddOrUpdate(note);
    }

    NoteInfo* FindNoteInfo(std::map<float, TimedLaneNotes>& source, float key, int lane) {
        auto it = source.find(key);
        return it == source.end() ? nullptr : it->second.Find(lane);
    }

    std::vector<MusicScoreInfo> ConvertMusicEventList() {
        struct Event {
            int barIndex = 0;
            float progress = 0.0f;
            int priority = 0;
            ScoreEventType type = ScoreEventType::BPM;
            float value = 0.0f;
        };

        std::vector<Event> events;
        bool hasTimeSignatureAtZero = std::any_of(timeSignatures.begin(), timeSignatures.end(), [](const TimeSignatureInfo& info) {
            return info.startBarIndex == 0;
        });
        if (!hasTimeSignatureAtZero) {
            events.push_back({ 0, 0.0f, 0, ScoreEventType::TimeSignature, DefaultTimeSignature });
        }
        for (const auto& info : timeSignatures) {
            events.push_back({ info.startBarIndex, 0.0f, 0, ScoreEventType::TimeSignature, info.timeSignature });
        }

        bool hasBpmAtZero = std::any_of(bpmInfos.begin(), bpmInfos.end(), [](const BpmInfo& info) {
            return info.bar == 0 && Approximately(info.barProgress, 0.0f);
        });
        if (!hasBpmAtZero) {
            events.push_back({ 0, 0.0f, 1, ScoreEventType::BPM, DefaultBpm });
        }
        for (const auto& info : bpmInfos) {
            events.push_back({ info.bar, info.barProgress, 1, ScoreEventType::BPM, info.bpm });
        }
        for (const auto& info : highSpeedInfos) {
            events.push_back({ info.barIndex, GetTickOffsetBarProgress(info.barIndex, info.tickOffset), 2, ScoreEventType::HighSpeed, info.value });
        }
        for (const auto& info : volumeInfos) {
            events.push_back({ info.barIndex, GetTickOffsetBarProgress(info.barIndex, info.tickOffset), 3, ScoreEventType::SeVolume, info.value });
        }

        std::sort(events.begin(), events.end(), [](const Event& left, const Event& right) {
            if (left.barIndex != right.barIndex) return left.barIndex < right.barIndex;
            if (!Approximately(left.progress, right.progress)) return left.progress < right.progress;
            return left.priority < right.priority;
        });

        std::vector<MusicScoreInfo> result;
        float bpm = DefaultBpm;
        float timeSignature = DefaultTimeSignature;
        float speedRatio = DefaultSpeedRatio;
        float seVolume = DefaultSeVolume;
        std::size_t index = 0;
        while (index < events.size()) {
            int bar = events[index].barIndex;
            float progress = std::max(0.0f, events[index].progress);
            while (index < events.size()
                && events[index].barIndex == bar
                && Approximately(std::max(0.0f, events[index].progress), progress)) {
                const Event& event = events[index];
                switch (event.type) {
                case ScoreEventType::TimeSignature: timeSignature = event.value; break;
                case ScoreEventType::BPM: bpm = event.value; break;
                case ScoreEventType::HighSpeed: speedRatio = event.value; break;
                case ScoreEventType::SeVolume: seVolume = event.value; break;
                }
                ++index;
            }
            result.push_back({ bar, progress, 0.0f, bpm, timeSignature, speedRatio, seVolume });
        }
        if (result.empty() || result.front().bar != 0 || !Approximately(result.front().barProgress, 0.0f)) {
            result.insert(result.begin(), { 0, 0.0f, 0.0f, DefaultBpm, DefaultTimeSignature, DefaultSpeedRatio, DefaultSeVolume });
        }
        CalcTime(result);
        return result;
    }

    float GetTickOffsetBarProgress(int barIndex, int tickOffset) const {
        float timeSignature = DefaultTimeSignature;
        std::vector<TimeSignatureInfo> sorted = timeSignatures;
        std::sort(sorted.begin(), sorted.end(), [](const TimeSignatureInfo& a, const TimeSignatureInfo& b) {
            return a.startBarIndex < b.startBarIndex;
        });
        for (const auto& info : sorted) {
            if (info.startBarIndex > barIndex) {
                break;
            }
            timeSignature = info.timeSignature;
        }
        float barTicks = timeSignature * static_cast<float>(ticksPerBeat);
        return barTicks <= 0.0f ? 0.0f : static_cast<float>(tickOffset) / barTicks;
    }

    static void CalcTime(std::vector<MusicScoreInfo>& infos) {
        if (infos.empty()) {
            return;
        }
        std::sort(infos.begin(), infos.end(), [](const MusicScoreInfo& a, const MusicScoreInfo& b) {
            if (a.bar != b.bar) return a.bar < b.bar;
            return a.barProgress < b.barProgress;
        });
        float time = 0.0f;
        MusicScoreInfo previous = infos[0];
        infos[0].time = 0.0f;
        for (std::size_t i = 1; i < infos.size(); ++i) {
            MusicScoreInfo current = infos[i];
            float deltaBars = F32(F32(static_cast<float>(current.bar - previous.bar) + current.barProgress) - previous.barProgress);
            float bpm = previous.bpm <= 0.0f ? DefaultBpm : previous.bpm;
            float deltaTime = F32(F32(F32(deltaBars * previous.timeSignature) * 60.0f) / bpm);
            time = F32(time + deltaTime);
            current.time = time;
            infos[i] = current;
            previous = current;
        }
    }

    static int FindScoreInfoIndexForBar(int bar, float barProgress, const std::vector<MusicScoreInfo>& infos) {
        for (std::size_t i = 0; i < infos.size(); ++i) {
            if (i + 1 == infos.size()
                || infos[i + 1].bar > bar
                || (infos[i + 1].bar == bar && infos[i + 1].barProgress >= barProgress)) {
                return static_cast<int>(i);
            }
        }
        return 0;
    }

    static MusicScoreInfo GenerateNoteMusicScoreInfo(int bar, float barProgress, const std::vector<MusicScoreInfo>& infos) {
        if (infos.empty()) {
            return { bar, barProgress, 0.0f, DefaultBpm, DefaultTimeSignature, DefaultSpeedRatio, DefaultSeVolume };
        }
        int index = FindScoreInfoIndexForBar(bar, barProgress, infos);
        MusicScoreInfo info = infos[static_cast<std::size_t>(index)];
        float barDuration = info.bpm == 0.0f ? 0.0f : F32(F32(info.timeSignature * 60.0f) / info.bpm);
        float barDelta = F32(static_cast<float>(bar - info.bar));
        float progressDelta = F32(barProgress - info.barProgress);
        float time = F32(F32(info.time + F32(barDuration * barDelta)) + F32(barDuration * progressDelta));
        return { bar, barProgress, time, info.bpm, info.timeSignature, info.speedRatio, info.seVolume };
    }

    static NoteNode* NewNode(MusicScore& score, const MusicScoreInfo& info, int id, int laneStart,
        int laneEnd, NoteCategory category, NoteType type, float speedRatio,
        NoteDirection direction, NoteLineType lineType, InternalNoteKind kind, bool hasJudgment) {
        auto node = std::make_unique<NoteNode>();
        node->info = info;
        node->sourceId = id;
        node->laneStart = laneStart;
        node->laneEnd = laneEnd;
        node->laneStartF = static_cast<float>(laneStart);
        node->laneEndF = static_cast<float>(laneEnd);
        node->category = category;
        node->type = type;
        node->direction = direction;
        node->lineType = lineType;
        node->kind = kind;
        node->hasJudgment = hasJudgment;
        node->speedRatio = speedRatio;
        node->noteList.push_back(node.get());
        node->viewNoteList.push_back(node.get());
        NoteNode* raw = node.get();
        score.nodes.push_back(std::move(node));
        return raw;
    }

    void ConvertMusicScoreNoteList(MusicScore& score) {
        int id = 0;
        ConvertNoteInfoDictionary(noteInfoDict, score, id, false);
        ConvertNoteInfoDictionary(guideInfoDict, score, id, true);
        for (auto& entry : tmpLong) {
            SortNoteLists(entry.second);
        }
        for (auto& entry : tmpGuide) {
            SortNoteLists(entry.second);
        }
    }

    void ConvertNoteInfoDictionary(std::map<float, TimedLaneNotes>& source, MusicScore& score, int& id, bool guideDictionary) {
        (void)guideDictionary;
        for (auto& entry : source) {
            for (const NoteInfo& noteInfo : entry.second.notes) {
                MusicScoreInfo info = GenerateNoteMusicScoreInfo(noteInfo.bar, noteInfo.barProgress, score.infos);
                int laneStart = noteInfo.lane;
                int laneEnd = noteInfo.lane + noteInfo.width - 1;
                if (options.mirror) {
                    int mirroredStart = LaneMaxIndex - laneEnd;
                    int mirroredEnd = LaneMaxIndex - laneStart;
                    laneStart = mirroredStart;
                    laneEnd = mirroredEnd;
                }

                switch (noteInfo.category) {
                case NoteCategory::Normal:
                    ConvertNormalNote(score, id, noteInfo, info, laneStart, laneEnd);
                    break;
                case NoteCategory::Flick:
                    ConvertFlickNote(score, id, noteInfo, info, laneStart, laneEnd);
                    break;
                case NoteCategory::Long:
                    ConvertLongLikeNote(score, id, noteInfo, info, laneStart, laneEnd, InternalNoteKind::Long, true);
                    break;
                case NoteCategory::Connection:
                    ConvertConnectionNote(score, id, noteInfo, info, laneStart, laneEnd, InternalNoteKind::Connection, NoteCategory::Connection, true);
                    break;
                case NoteCategory::Hidden:
                    ConvertConnectionNote(score, id, noteInfo, info, laneStart, laneEnd, InternalNoteKind::HiddenConnection, NoteCategory::Hidden, false);
                    break;
                case NoteCategory::Friction:
                    ConvertFrictionNote(score, id, noteInfo, info, laneStart, laneEnd);
                    break;
                case NoteCategory::FrictionHide:
                    ConvertFrictionHideNote(score, id, noteInfo, info, laneStart, laneEnd);
                    break;
                case NoteCategory::FrictionLong:
                    ConvertLongLikeNote(score, id, noteInfo, info, laneStart, laneEnd, InternalNoteKind::FrictionLong, true);
                    break;
                case NoteCategory::FrictionHideLong:
                    ConvertLongLikeNote(score, id, noteInfo, info, laneStart, laneEnd, InternalNoteKind::FrictionHideLong, false);
                    break;
                case NoteCategory::FrictionFlick:
                    ConvertFrictionFlickNote(score, id, noteInfo, info, laneStart, laneEnd);
                    break;
                case NoteCategory::Guide:
                    ConvertGuideNote(score, id, noteInfo, info, laneStart, laneEnd);
                    break;
                case NoteCategory::GuideEnd:
                    ConvertGuideEndNote(score, id, noteInfo, info, laneStart, laneEnd);
                    break;
                case NoteCategory::GuideHidden:
                    ConvertGuideHiddenNote(score, id, noteInfo, info, laneStart, laneEnd);
                    break;
                default:
                    break;
                }
            }
        }
    }

    void ConvertNormalNote(MusicScore& score, int& id, const NoteInfo& noteInfo, const MusicScoreInfo& info, int laneStart, int laneEnd) {
        InternalNoteKind kind = noteInfo.isSkip ? InternalNoteKind::HiddenConnection : InternalNoteKind::Normal;
        NoteCategory category = noteInfo.category;
        NoteNode* note = NewNode(score, info, id++, laneStart, laneEnd, category, noteInfo.type,
            noteInfo.speedRatio, NoteDirection::Default,
            noteInfo.isSkip ? noteInfo.lineType : NoteLineType::Linear,
            kind, !noteInfo.isSkip);
        if (noteInfo.isSkip) {
            note->isSkip = true;
            note->hasJudgment = false;
        }
        LongJoinCheck(score, noteInfo, note);
    }

    void ConvertFlickNote(MusicScore& score, int& id, const NoteInfo& noteInfo, const MusicScoreInfo& info, int laneStart, int laneEnd) {
        NoteNode* note = NewNode(score, info, id++, laneStart, laneEnd, noteInfo.category, noteInfo.type,
            noteInfo.speedRatio, noteInfo.direction, noteInfo.lineType, InternalNoteKind::Flick, true);
        LongJoinCheck(score, noteInfo, note);
    }

    void ConvertFrictionFlickNote(MusicScore& score, int& id, const NoteInfo& noteInfo, const MusicScoreInfo& info, int laneStart, int laneEnd) {
        NoteNode* note = NewNode(score, info, id++, laneStart, laneEnd, noteInfo.category, noteInfo.type,
            noteInfo.speedRatio, noteInfo.direction, noteInfo.lineType, InternalNoteKind::FrictionFlick, true);
        LongJoinCheck(score, noteInfo, note);
    }

    void ConvertFrictionNote(MusicScore& score, int& id, const NoteInfo& noteInfo, const MusicScoreInfo& info, int laneStart, int laneEnd) {
        NoteNode* note = NewNode(score, info, id++, laneStart, laneEnd, noteInfo.category, noteInfo.type,
            noteInfo.speedRatio, NoteDirection::Default, noteInfo.lineType, InternalNoteKind::Friction, true);
        LongJoinCheck(score, noteInfo, note);
    }

    void ConvertFrictionHideNote(MusicScore& score, int& id, const NoteInfo& noteInfo, const MusicScoreInfo& info, int laneStart, int laneEnd) {
        NoteNode* note = NewNode(score, info, id++, laneStart, laneEnd, noteInfo.category, noteInfo.type,
            noteInfo.speedRatio, NoteDirection::Default, noteInfo.lineType, InternalNoteKind::FrictionHide, false);
        LongJoinCheck(score, noteInfo, note);
    }

    void ConvertLongLikeNote(MusicScore& score, int& id, const NoteInfo& noteInfo, const MusicScoreInfo& info,
        int laneStart, int laneEnd, InternalNoteKind kind, bool hasJudgment) {
        NoteNode* note = NewNode(score, info, id++, laneStart, laneEnd, noteInfo.category, noteInfo.type,
            noteInfo.speedRatio, NoteDirection::Default, noteInfo.lineType, kind, hasJudgment);
        LongJoinCheck(score, noteInfo, note);
    }

    void ConvertConnectionNote(MusicScore& score, int& id, const NoteInfo& noteInfo, const MusicScoreInfo& info,
        int laneStart, int laneEnd, InternalNoteKind kind, NoteCategory category, bool hasJudgment) {
        NoteNode* note = NewNode(score, info, id++, laneStart, laneEnd, category, noteInfo.type,
            noteInfo.speedRatio, NoteDirection::Default, noteInfo.lineType, kind, hasJudgment);
        LongConnectionCheck(score, noteInfo, note);
    }

    void ConvertGuideNote(MusicScore& score, int& id, const NoteInfo& noteInfo, const MusicScoreInfo& info, int laneStart, int laneEnd) {
        NoteNode* note = NewNode(score, info, id++, laneStart, laneEnd, noteInfo.category, noteInfo.type,
            noteInfo.speedRatio, NoteDirection::Default, noteInfo.lineType, InternalNoteKind::Guide, false);
        GuideJoinCheck(score, noteInfo, note);
    }

    void ConvertGuideEndNote(MusicScore& score, int& id, const NoteInfo& noteInfo, const MusicScoreInfo& info, int laneStart, int laneEnd) {
        NoteNode* note = NewNode(score, info, id++, laneStart, laneEnd, noteInfo.category, noteInfo.type,
            noteInfo.speedRatio, NoteDirection::Default, noteInfo.lineType, InternalNoteKind::GuideEnd, false);
        GuideJoinCheck(score, noteInfo, note);
    }

    void ConvertGuideHiddenNote(MusicScore& score, int& id, const NoteInfo& noteInfo, const MusicScoreInfo& info, int laneStart, int laneEnd) {
        NoteNode* note = NewNode(score, info, id++, laneStart, laneEnd, noteInfo.category, noteInfo.type,
            noteInfo.speedRatio, NoteDirection::Default, noteInfo.lineType, InternalNoteKind::GuideHiddenConnection, false);
        GuideJoinCheck(score, noteInfo, note);
    }

    void LongJoinCheck(MusicScore& score, const NoteInfo& noteInfo, NoteNode* note) {
        if (noteInfo.longNo == -1) {
            score.roots.push_back(note);
            return;
        }

        if ((note->kind == InternalNoteKind::Long
                || note->kind == InternalNoteKind::FrictionLong
                || note->kind == InternalNoteKind::FrictionHideLong)
            && (noteInfo.category == NoteCategory::Long
                || noteInfo.category == NoteCategory::FrictionLong
                || noteInfo.category == NoteCategory::FrictionHideLong)) {
            tmpLong[noteInfo.longNo] = note;
            score.roots.push_back(note);
            return;
        }

        LongConnectionCheck(score, noteInfo, note);
        if (note->parent != nullptr) {
            AddComboNote(score, note, note->parent);
        }
    }

    void GuideJoinCheck(MusicScore& score, const NoteInfo& noteInfo, NoteNode* note) {
        if (noteInfo.longNo == -1) {
            score.roots.push_back(note);
            return;
        }

        if (note->kind == InternalNoteKind::Guide && noteInfo.category == NoteCategory::Guide) {
            tmpGuide[noteInfo.longNo] = note;
            score.roots.push_back(note);
            return;
        }

        GuideConnectionCheck(score, noteInfo, note);
    }

    void LongConnectionCheck(MusicScore& score, const NoteInfo& noteInfo, NoteNode* note) {
        auto it = tmpLong.find(noteInfo.longNo);
        if (noteInfo.longNo == -1 || it == tmpLong.end()) {
            score.roots.push_back(note);
            return;
        }

        NoteNode* parent = it->second;
        if (noteInfo.category == NoteCategory::Connection
            || noteInfo.category == NoteCategory::Hidden
            || noteInfo.category == NoteCategory::Skip) {
            AddConnectionNote(parent, note);
            if (noteInfo.isSkip) {
                note->isSkip = true;
            }
        } else {
            SetParentNote(note, parent);
            AddNoteListAndSetupChildNote(parent, note);
        }
        SortNoteLists(parent);
    }

    void GuideConnectionCheck(MusicScore& score, const NoteInfo& noteInfo, NoteNode* note) {
        auto it = tmpGuide.find(noteInfo.longNo);
        if (noteInfo.longNo == -1 || it == tmpGuide.end()) {
            score.roots.push_back(note);
            return;
        }

        NoteNode* parent = it->second;
        if (noteInfo.category == NoteCategory::GuideHidden) {
            AddConnectionNote(parent, note);
        } else {
            SetParentNote(note, parent);
            AddNoteListAndSetupChildNote(parent, note);
        }
        SortNoteLists(parent);
    }

    void SetParentNote(NoteNode* note, NoteNode* parent) {
        note->parent = parent;
        if (parent->type == NoteType::Critical) {
            note->type = parent->type;
        }

        switch (note->kind) {
        case InternalNoteKind::Normal:
            note->type = (parent->type == NoteType::Critical || note->type == NoteType::Critical)
                ? NoteType::Critical
                : NoteType::Default;
            note->category = NoteCategory::Long;
            break;
        case InternalNoteKind::Friction:
            note->type = (parent->type == NoteType::Critical || note->type == NoteType::Critical)
                ? NoteType::Critical
                : NoteType::Default;
            note->category = NoteCategory::FrictionLong;
            break;
        case InternalNoteKind::FrictionHide:
            note->type = (parent->type == NoteType::Critical || note->type == NoteType::Critical)
                ? NoteType::Critical
                : NoteType::Default;
            note->category = NoteCategory::FrictionHideLong;
            break;
        case InternalNoteKind::GuideEnd:
            note->category = NoteCategory::Guide;
            break;
        default:
            break;
        }
    }

    void AddConnectionNote(NoteNode* parent, NoteNode* connectionNote) {
        if (parent == nullptr || connectionNote == nullptr) {
            return;
        }
        connectionNote->speedRatio = parent->speedRatio;
        parent->noteList.push_back(connectionNote);
        parent->viewNoteList.push_back(connectionNote);
        SetParentNote(connectionNote, parent);
    }

    void AddNoteListAndSetupChildNote(NoteNode* parent, NoteNode* note) {
        if (parent == nullptr || note == nullptr) {
            return;
        }
        note->speedRatio = parent->speedRatio;
        parent->child = note;
        parent->noteList.push_back(note);
        parent->viewNoteList.push_back(note);
        SortNoteLists(parent);
    }

    void AddHoldCombo(NoteNode* parent, NoteNode* combo) {
        if (parent == nullptr || combo == nullptr) {
            return;
        }
        combo->speedRatio = parent->speedRatio;
        parent->noteList.push_back(combo);
        SetParentNote(combo, parent);
    }

    void AddComboNote(MusicScore& score, NoteNode* note, NoteNode* longNote) {
        if (!options.needCombo || note == nullptr || longNote == nullptr || options.longNoteComboBeat <= 0) {
            return;
        }
        int beat = options.longNoteComboBeat;
        int startIndex = FloorToInt(longNote->info.barProgress * static_cast<float>(beat)) + 1 + longNote->info.bar * beat;
        int endIndex = CeilToInt(note->info.barProgress * static_cast<float>(beat)) - 1 + note->info.bar * beat;
        for (int i = startIndex; i <= endIndex; ++i) {
            MusicScoreInfo comboInfo = GenerateNoteMusicScoreInfo(i / beat, static_cast<float>(i % beat) / static_cast<float>(beat), score.infos);
            NoteNode* combo = NewNode(score, comboInfo, 0, 0, 0, NoteCategory::Combo, longNote->type,
                0.0f, NoteDirection::Default, NoteLineType::Linear, InternalNoteKind::LongHoldCombo, true);
            combo->isSkip = true;
            AddHoldCombo(longNote, combo);
        }
        SortNoteLists(longNote);
    }

    static void SortNoteLists(NoteNode* parent) {
        if (parent == nullptr) {
            return;
        }
        DotNetSortByTime(parent->noteList);
        DotNetSortByTime(parent->viewNoteList);
    }

    void ResettingNotes(MusicScore& score) {
        for (NoteNode* root : score.roots) {
            Resetting(root);
        }
    }

    void Resetting(NoteNode* data) {
        if (data == nullptr || data->viewNoteList.empty()) {
            return;
        }
        std::vector<NoteNode*> viewNotes;
        for (NoteNode* note : data->viewNoteList) {
            if (note != nullptr && !note->isSkip) {
                viewNotes.push_back(note);
            }
        }
        for (std::size_t i = 0; i + 1 < viewNotes.size(); ++i) {
            GetSkipData(viewNotes[i], viewNotes[i + 1], data);
        }
    }

    void GetSkipData(NoteNode* startNote, NoteNode* endNote, NoteNode* data) {
        if (startNote == nullptr || endNote == nullptr || data == nullptr || data->viewNoteList.empty()) {
            return;
        }
        bool inRange = false;
        for (NoteNode* viewNote : data->viewNoteList) {
            if (viewNote == nullptr) {
                continue;
            }
            if (viewNote == startNote) {
                inRange = true;
            }
            if (viewNote == endNote) {
                return;
            }
            if (!inRange || !viewNote->isSkip) {
                continue;
            }
            float denom = F32(endNote->info.time - startNote->info.time);
            float rawWidthProgress = denom == 0.0f ? 0.0f : F32(F32(viewNote->info.time - startNote->info.time) / denom);
            float widthProgress = F32(1.0f - Clamp01(rawWidthProgress));
            float lineProgress = GetNoteLineParentProgress(viewNote->info.time, startNote, endNote);
            float startCenter = F32(F32(startNote->laneStartF + startNote->laneEndF) * 0.5f);
            float endCenter = F32(F32(endNote->laneStartF + endNote->laneEndF) * 0.5f);
            float center = F32(startCenter + F32(Clamp01(lineProgress) * F32(endCenter - startCenter)));
            float startWidth = F32(startNote->laneEndF - startNote->laneStartF);
            float endWidth = F32(endNote->laneEndF - endNote->laneStartF);
            float width = F32(F32(startWidth + F32(Clamp01(widthProgress) * F32(endWidth - startWidth))) * 0.5f);
            float laneStart = Clamp(F32(center - width), 0.0f, static_cast<float>(LaneMaxIndex));
            float laneEnd = Clamp(F32(center + width), 0.0f, static_cast<float>(LaneMaxIndex));
            viewNote->laneStart = FloorToInt(laneStart);
            viewNote->laneEnd = FloorToInt(laneEnd);
            viewNote->laneStartF = laneStart;
            viewNote->laneEndF = laneEnd;
        }
    }

    static float GetNoteLineParentProgress(float time, const NoteNode* startNote, const NoteNode* endNote) {
        float duration = F32(endNote->info.time - startNote->info.time);
        if (Approximately(duration, 0.0f)) {
            return 1.0f;
        }
        float progress = Clamp01(F32(F32(time - startNote->info.time) / duration));
        switch (startNote->lineType) {
        case NoteLineType::EaseOut:
        {
            float inverse = F32(1.0f - progress);
            return F32(1.0f - F32(inverse * inverse));
        }
        case NoteLineType::EaseIn:
            return F32(progress * progress);
        default:
            return progress;
        }
    }
};

static std::vector<MusicScoreInfo> CreateSortedMusicScoreInfoList(const std::vector<MusicScoreInfo>& infos) {
    std::vector<MusicScoreInfo> result = infos;
    std::sort(result.begin(), result.end(), [](const MusicScoreInfo& a, const MusicScoreInfo& b) {
        if (a.bar != b.bar) return a.bar < b.bar;
        return a.barProgress < b.barProgress;
    });
    return result;
}

static std::int64_t CalculateTicksFromBarAndProgressSorted(int bar, float barProgress, const std::vector<MusicScoreInfo>& sortedInfos) {
    if (sortedInfos.empty()) {
        return static_cast<std::int64_t>(TicksPerBar) * bar + RoundToInt64(barProgress * static_cast<float>(TicksPerBar));
    }
    std::int64_t ticks = 0;
    int currentBar = 0;
    float currentBarLength = static_cast<float>(TicksPerBar);
    for (const MusicScoreInfo& info : sortedInfos) {
        int nextBar = std::min(bar, info.bar);
        if (nextBar - currentBar >= 1) {
            ticks += static_cast<std::int64_t>(currentBarLength * static_cast<float>(nextBar - currentBar));
            currentBar = nextBar;
        }
        if (info.bar > bar || (info.bar == bar && info.barProgress > barProgress)) {
            break;
        }
        currentBarLength = info.timeSignature * 0.25f * static_cast<float>(TicksPerBar);
    }
    if (bar - currentBar >= 1) {
        ticks += static_cast<std::int64_t>(currentBarLength * static_cast<float>(bar - currentBar));
    }
    return ticks + RoundToInt64(currentBarLength * barProgress);
}

static std::string FormatTimeSignatureText(float timeSignature) {
    if (Approximately(timeSignature, 2.0f)) return "2/4";
    if (Approximately(timeSignature, 3.0f)) return "3/4";
    if (Approximately(timeSignature, 4.0f)) return "4/4";
    if (Approximately(timeSignature, 5.0f)) return "5/4";
    if (Approximately(timeSignature, 6.0f)) return "6/4";
    if (Approximately(timeSignature, 7.0f)) return "7/4";
    if (Approximately(timeSignature, 8.0f)) return "8/4";
    if (timeSignature <= 0.0f) return "4/4";
    int denominators[] = { 4, 8, 16, 2, 1, 32 };
    for (int denominator : denominators) {
        float numerator = static_cast<float>(denominator) * timeSignature * 0.25f;
        int roundedNumerator = static_cast<int>(std::nearbyint(numerator));
        if (roundedNumerator >= 1 && std::fabs(numerator - static_cast<float>(roundedNumerator)) < 0.001f) {
            return std::to_string(roundedNumerator) + "/" + std::to_string(denominator);
        }
    }
    return "4/4";
}

static NoteBaseType ToNoteBaseType(const NoteNode* note) {
    switch (note->kind) {
    case InternalNoteKind::GuideEnd: return NoteBaseType::GuideEnd;
    case InternalNoteKind::FrictionHide: return NoteBaseType::FrictionHide;
    case InternalNoteKind::Friction: return NoteBaseType::Friction;
    case InternalNoteKind::GuideHiddenConnection: return NoteBaseType::GuideHiddenConnection;
    case InternalNoteKind::HiddenConnection: return NoteBaseType::HiddenConnection;
    case InternalNoteKind::FrictionHideLong: return NoteBaseType::FrictionHideLong;
    case InternalNoteKind::Guide: return NoteBaseType::Guide;
    case InternalNoteKind::FrictionLong: return NoteBaseType::FrictionLong;
    case InternalNoteKind::Long: return NoteBaseType::Long;
    case InternalNoteKind::Connection: return NoteBaseType::Connection;
    case InternalNoteKind::FrictionFlick: return NoteBaseType::FrictionFlick;
    case InternalNoteKind::Flick: return NoteBaseType::Flick;
    case InternalNoteKind::LongHoldCombo: return NoteBaseType::LongHoldCombo;
    case InternalNoteKind::Normal: return NoteBaseType::Normal;
    }
    return NoteBaseType::Normal;
}

static NoteCategory SerializedCategory(const NoteNode* note) {
    NoteCategory category = note->category;
    if (note->kind == InternalNoteKind::FrictionHide && category == NoteCategory::FrictionHideLong) {
        return NoteCategory::FrictionHide;
    }
    if (note->kind == InternalNoteKind::Friction && category == NoteCategory::FrictionLong) {
        return NoteCategory::Friction;
    }
    return category;
}

static MakerNote FromNoteBase(const NoteNode* note, int id, const std::vector<MusicScoreInfo>& sortedInfos) {
    MakerNote maker;
    maker.id = id;
    maker.ticks = CalculateTicksFromBarAndProgressSorted(note->info.bar, note->info.barProgress, sortedInfos);
    maker.laneStart = note->laneStart;
    maker.laneEnd = note->laneEnd;
    maker.category = SerializedCategory(note);
    maker.type = note->type;
    maker.speedRatio = note->speedRatio;
    maker.noteLineType = note->lineType;
    maker.noteBaseType = ToNoteBaseType(note);
    maker.direction = note->direction;
    maker.isSkip = note->isSkip;
    return maker;
}

static void AddMakerNoteArray(const NoteNode* root, int& idCount,
    const std::vector<MusicScoreInfo>& sortedInfos, std::vector<MakerNote>& result) {
    if (root == nullptr) {
        return;
    }
    MakerNote first = FromNoteBase(root, ++idCount, sortedInfos);
    if (root->noteList.size() < 2) {
        result.push_back(first);
        return;
    }
    std::vector<MakerNote> local;
    local.reserve(root->noteList.size());
    local.push_back(first);
    for (std::size_t i = 1; i < root->noteList.size(); ++i) {
        MakerNote current = FromNoteBase(root->noteList[i], ++idCount, sortedInfos);
        local.back().nextConnectionId = current.id;
        current.previousConnectionId = local.back().id;
        local.push_back(current);
    }
    result.insert(result.end(), local.begin(), local.end());
}

static MakerEvent CreateEvent(int id, ScoreEventType type, std::int64_t ticks, float changeValue) {
    MakerEvent event;
    event.id = id;
    event.eventType = type;
    event.ticks = ticks;
    event.changeFloat = changeValue;
    event.changeIsString = false;
    return event;
}

static MakerEvent CreateEvent(int id, ScoreEventType type, std::int64_t ticks, std::string changeValue) {
    MakerEvent event;
    event.id = id;
    event.eventType = type;
    event.ticks = ticks;
    event.changeString = std::move(changeValue);
    event.changeIsString = true;
    return event;
}

static void AddChangedEvent(const MusicScoreInfo& info, const MusicScoreInfo& before,
    std::vector<MakerEvent>& result, const std::vector<MusicScoreInfo>& sortedInfos, int& idCount) {
    std::int64_t ticks = CalculateTicksFromBarAndProgressSorted(info.bar, info.barProgress, sortedInfos);
    if (info.bpm != before.bpm) {
        result.push_back(CreateEvent(++idCount, ScoreEventType::BPM, ticks, info.bpm));
    }
    if (info.timeSignature != before.timeSignature) {
        result.push_back(CreateEvent(++idCount, ScoreEventType::TimeSignature, ticks, FormatTimeSignatureText(info.timeSignature)));
    }
    if (info.speedRatio != before.speedRatio) {
        result.push_back(CreateEvent(++idCount, ScoreEventType::HighSpeed, ticks, info.speedRatio));
    }
    if (info.seVolume != before.seVolume) {
        result.push_back(CreateEvent(++idCount, ScoreEventType::SeVolume, ticks, info.seVolume));
    }
}

static std::vector<MakerEvent> ConvertEventList(const std::vector<MusicScoreInfo>& infos, int& idCount) {
    std::vector<MakerEvent> result;
    std::vector<MusicScoreInfo> sortedInfos = CreateSortedMusicScoreInfoList(infos);
    if (infos.empty()) {
        return result;
    }
    const MusicScoreInfo& first = infos[0];
    std::int64_t ticks = CalculateTicksFromBarAndProgressSorted(first.bar, first.barProgress, sortedInfos);
    result.push_back(CreateEvent(++idCount, ScoreEventType::BPM, ticks, first.bpm));
    result.push_back(CreateEvent(++idCount, ScoreEventType::TimeSignature, ticks, FormatTimeSignatureText(first.timeSignature)));
    result.push_back(CreateEvent(++idCount, ScoreEventType::HighSpeed, ticks, first.speedRatio));
    result.push_back(CreateEvent(++idCount, ScoreEventType::SeVolume, ticks, first.seVolume));
    for (std::size_t i = 1; i < infos.size(); ++i) {
        AddChangedEvent(infos[i], infos[i - 1], result, sortedInfos, idCount);
    }
    return result;
}

static bool IsTraceGuideSingleCleanupCategory(NoteCategory category) {
    return category == NoteCategory::FrictionHide
        || category == NoteCategory::Guide
        || category == NoteCategory::GuideHidden
        || category == NoteCategory::Hidden;
}

static bool LaneOverlaps(const MakerNote& a, const MakerNote& b) {
    int aStart = std::max(0, std::min(11, a.laneStart));
    int aEnd = std::max(0, std::min(11, a.laneEnd));
    if (aEnd < aStart) std::swap(aStart, aEnd);
    int bStart = std::max(0, std::min(11, b.laneStart));
    int bEnd = std::max(0, std::min(11, b.laneEnd));
    if (bEnd < bStart) std::swap(bStart, bEnd);
    return aStart <= bEnd && aEnd >= bStart;
}

static void RemoveOverlappingTraceGuideSingleNotes(std::vector<MakerNote>& notes) {
    std::unordered_set<int> removeIds;
    for (const MakerNote& note : notes) {
        if (removeIds.find(note.id) != removeIds.end()) {
            continue;
        }
        if (!IsTraceGuideSingleCleanupCategory(note.category)
            || note.previousConnectionId != -1
            || note.nextConnectionId != -1) {
            continue;
        }
        for (const MakerNote& other : notes) {
            if (note.id == other.id || removeIds.find(other.id) != removeIds.end()) {
                continue;
            }
            if (other.ticks == note.ticks
                && (other.previousConnectionId != -1 || other.nextConnectionId != -1)
                && LaneOverlaps(note, other)) {
                removeIds.insert(note.id);
                break;
            }
        }
    }
    if (!removeIds.empty()) {
        notes.erase(std::remove_if(notes.begin(), notes.end(), [&](const MakerNote& note) {
            return removeIds.find(note.id) != removeIds.end();
        }), notes.end());
    }
}

static MakerData CreateMakerData(const MusicScore& score) {
    MakerData data;
    int idCount = 0;
    data.events = ConvertEventList(score.infos, idCount);
    std::vector<MusicScoreInfo> sortedInfos = CreateSortedMusicScoreInfoList(score.infos);
    for (const NoteNode* root : score.roots) {
        AddMakerNoteArray(root, idCount, sortedInfos, data.notes);
    }
    std::sort(data.notes.begin(), data.notes.end(), [](const MakerNote& a, const MakerNote& b) {
        if (a.ticks != b.ticks) return a.ticks < b.ticks;
        return a.id < b.id;
    });
    for (const MakerNote& note : data.notes) {
        if (data.musicScoreTicksMax < note.ticks) {
            data.musicScoreTicksMax = note.ticks;
        }
    }
    RemoveOverlappingTraceGuideSingleNotes(data.notes);
    return data;
}

static int CalculateTotalComboCount(const MusicScore& score) {
    int count = 0;
    for (const NoteNode* root : score.roots) {
        if (root == nullptr) {
            continue;
        }
        for (const NoteNode* note : root->noteList) {
            if (note != nullptr && note->hasJudgment) {
                ++count;
            }
        }
    }
    return count;
}

static void WriteMakerEvent(JsonWriter& writer, const MakerEvent& event, int& jsonId) {
    writer.Raw("{\"$id\":\"");
    writer.Int(NextJsonId(jsonId));
    writer.Raw("\",\"id\":");
    writer.Int(event.id);
    writer.Raw(",\"eventType\":");
    writer.Int(static_cast<int>(event.eventType));
    writer.Raw(",\"ticks\":");
    writer.Int(event.ticks);
    writer.Raw(",\"changeValue\":");
    if (event.changeIsString) {
        writer.String(event.changeString);
    } else {
        writer.Float(event.changeFloat);
    }
    writer.Raw("}");
}

static void WriteMakerNote(JsonWriter& writer, const MakerNote& note, int& jsonId) {
    writer.Raw("{\"$id\":\"");
    writer.Int(NextJsonId(jsonId));
    writer.Raw("\",\"id\":");
    writer.Int(note.id);
    writer.Raw(",\"ticks\":");
    writer.Int(note.ticks);
    writer.Raw(",\"laneStart\":");
    writer.Int(note.laneStart);
    writer.Raw(",\"laneEnd\":");
    writer.Int(note.laneEnd);
    writer.Raw(",\"category\":");
    writer.Int(static_cast<int>(note.category));
    writer.Raw(",\"type\":");
    writer.Int(static_cast<int>(note.type));
    writer.Raw(",\"speedRatio\":");
    writer.Float(note.speedRatio);
    writer.Raw(",\"noteLineType\":");
    writer.Int(static_cast<int>(note.noteLineType));
    writer.Raw(",\"noteBaseType\":");
    writer.Int(static_cast<int>(note.noteBaseType));
    writer.Raw(",\"previousConnectionId\":");
    writer.Int(note.previousConnectionId);
    writer.Raw(",\"nextConnectionId\":");
    writer.Int(note.nextConnectionId);
    writer.Raw(",\"direction\":");
    writer.Int(static_cast<int>(note.direction));
    writer.Raw(",\"isSkip\":");
    writer.Bool(note.isSkip);
    writer.Raw(",\"IsSingle\":");
    writer.Bool(note.previousConnectionId == -1 && note.nextConnectionId == -1);
    writer.Raw(",\"IsConnectedFirst\":");
    writer.Bool(note.previousConnectionId == -1 && note.nextConnectionId != -1);
    writer.Raw(",\"IsConnectedLast\":");
    writer.Bool(note.previousConnectionId != -1 && note.nextConnectionId == -1);
    writer.Raw("}");
}

static void WriteMakerDataObject(JsonWriter& writer, const MakerData& data, int& jsonId) {
    writer.Raw("{\"$id\":\"");
    writer.Int(NextJsonId(jsonId));
    writer.Raw("\",\"VersionCode\":1,\"MusicScoreEventDataList\":[");
    for (std::size_t i = 0; i < data.events.size(); ++i) {
        if (i != 0) writer.Raw(",");
        WriteMakerEvent(writer, data.events[i], jsonId);
    }
    writer.Raw("],\"EventArray\":[],\"NoteList\":[");
    for (std::size_t i = 0; i < data.notes.size(); ++i) {
        if (i != 0) writer.Raw(",");
        WriteMakerNote(writer, data.notes[i], jsonId);
    }
    writer.Raw("],\"MusicScoreTicksMax\":");
    writer.Int(data.musicScoreTicksMax);
    writer.Raw(",\"MusicId\":0,\"FullComboDataHash\":null}");
}

static std::string SerializeMakerData(const MakerData& data, const ConvertOptions& options) {
    JsonWriter writer;
    int jsonId = 1;
    if (options.wrapRepository) {
        writer.Raw("{\"$id\":\"");
        writer.Int(NextJsonId(jsonId));
        writer.Raw("\",\"MusicScoreMakerData\":");
        WriteMakerDataObject(writer, data, jsonId);
        writer.Raw(",\"BaseMusicScoreId\":");
        if (options.baseMusicScoreId.empty()) {
            writer.Raw("null");
        } else {
            writer.String(options.baseMusicScoreId);
        }
        writer.Raw(",\"BaseMusicDifficultyId\":");
        writer.Int(options.baseMusicDifficultyId);
        writer.Raw("}");
        return writer.Take();
    }
    WriteMakerDataObject(writer, data, jsonId);
    return writer.Take();
}

} // namespace

std::string ConvertSusToMakerJson(const std::string& susText, const ConvertOptions& options) {
    Converter converter(options);
    MusicScore score = converter.Convert(susText);
    MakerData data = CreateMakerData(score);
    return SerializeMakerData(data, options);
}

int CalculateSusComboCount(const std::string& susText, const ConvertOptions& options) {
    ConvertOptions comboOptions = options;
    comboOptions.needCombo = true;
    Converter converter(comboOptions);
    MusicScore score = converter.Convert(susText);
    return CalculateTotalComboCount(score);
}

} // namespace susjson
