#pragma once

#include <string>

namespace susjson {

struct ConvertOptions {
    bool mirror = false;
    bool needCombo = false;
    bool showPair = true;
    int longNoteComboBeat = 8;
    bool wrapRepository = false;
    std::string baseMusicScoreId;
    int baseMusicDifficultyId = -1;
};

std::string ConvertSusToMakerJson(const std::string& susText, const ConvertOptions& options = {});
int CalculateSusComboCount(const std::string& susText, const ConvertOptions& options = {});

} // namespace susjson
