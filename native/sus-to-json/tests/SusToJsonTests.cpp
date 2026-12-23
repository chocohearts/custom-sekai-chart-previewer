#include "SusToJson.hpp"

#include <iostream>
#include <string>

namespace {

bool TestBase36LongChannel() {
    const std::string sus =
        "#REQUEST \"ticks_per_beat 480\"\n"
        "#00002: 4\n"
        "#BPM01: 120\n"
        "#00008: 01\n"
        "#00032g:11\n"
        "#00132g:21\n";

    const std::string json = susjson::ConvertSusToMakerJson(sus);
    if (json.find("\"NoteList\":[]") != std::string::npos) {
        std::cerr << "base36 long channel g was ignored\n";
        return false;
    }
    if (json.find("\"previousConnectionId\":-1,\"nextConnectionId\":") == std::string::npos) {
        std::cerr << "base36 long channel g was not linked\n";
        return false;
    }
    return true;
}

} // namespace

int main() {
    return TestBase36LongChannel() ? 0 : 1;
}
