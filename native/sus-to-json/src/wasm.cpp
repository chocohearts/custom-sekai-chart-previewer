#include "SusToJson.hpp"

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#endif

#include <cstdlib>
#include <cstring>
#include <exception>
#include <string>

namespace {

char* CopyCString(const std::string& value) {
    char* result = static_cast<char*>(std::malloc(value.size() + 1));
    if (result == nullptr) {
        return nullptr;
    }
    std::memcpy(result, value.c_str(), value.size() + 1);
    return result;
}

} // namespace

extern "C" {

#ifdef __EMSCRIPTEN__
EMSCRIPTEN_KEEPALIVE
#endif
char* sus_to_json(const char* susText, int needCombo) {
    try {
        susjson::ConvertOptions options;
        options.needCombo = needCombo != 0;
        return CopyCString(susjson::ConvertSusToMakerJson(susText == nullptr ? "" : susText, options));
    } catch (const std::exception& ex) {
        return CopyCString(std::string("{\"error\":\"") + ex.what() + "\"}");
    }
}

#ifdef __EMSCRIPTEN__
EMSCRIPTEN_KEEPALIVE
#endif
int sus_combo_count(const char* susText) {
    try {
        susjson::ConvertOptions options;
        options.needCombo = true;
        return susjson::CalculateSusComboCount(susText == nullptr ? "" : susText, options);
    } catch (...) {
        return -1;
    }
}

#ifdef __EMSCRIPTEN__
EMSCRIPTEN_KEEPALIVE
#endif
void sus_free(char* ptr) {
    std::free(ptr);
}

}
