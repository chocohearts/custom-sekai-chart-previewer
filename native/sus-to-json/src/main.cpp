#include "SusToJson.hpp"

#include <fstream>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

struct CliOptions {
    std::string inputPath;
    std::string outputPath;
    susjson::ConvertOptions convert;
    bool comboCountOnly = false;
    bool showHelp = false;
};

std::string RequireValue(const std::vector<std::string>& args, std::size_t& index, const std::string& option) {
    if (index + 1 >= args.size()) {
        throw std::runtime_error(option + " requires a value.");
    }
    return args[++index];
}

CliOptions ParseArgs(int argc, char** argv) {
    CliOptions options;
    std::vector<std::string> args;
    for (int i = 1; i < argc; ++i) {
        args.emplace_back(argv[i]);
    }
    for (std::size_t i = 0; i < args.size(); ++i) {
        const std::string& arg = args[i];
        if (arg == "-h" || arg == "--help") {
            options.showHelp = true;
        } else if (arg == "-o" || arg == "--output") {
            options.outputPath = RequireValue(args, i, arg);
        } else if (arg == "--mirror") {
            options.convert.mirror = true;
        } else if (arg == "--combo") {
            options.convert.needCombo = true;
        } else if (arg == "--no-combo") {
            options.convert.needCombo = false;
        } else if (arg == "--combo-count") {
            options.comboCountOnly = true;
            options.convert.needCombo = true;
        } else if (arg == "--no-pair") {
            options.convert.showPair = false;
        } else if (arg == "--repository") {
            options.convert.wrapRepository = true;
        } else if (arg == "--combo-beat") {
            options.convert.longNoteComboBeat = std::stoi(RequireValue(args, i, arg));
        } else if (arg == "--base-score-id") {
            options.convert.baseMusicScoreId = RequireValue(args, i, arg);
        } else if (arg == "--base-difficulty-id") {
            options.convert.baseMusicDifficultyId = std::stoi(RequireValue(args, i, arg));
        } else if (!arg.empty() && arg[0] == '-') {
            throw std::runtime_error("Unknown option: " + arg);
        } else {
            if (!options.inputPath.empty()) {
                throw std::runtime_error("Only one input SUS path is supported.");
            }
            options.inputPath = arg;
        }
    }
    if (!options.showHelp && options.inputPath.empty()) {
        throw std::runtime_error("Input SUS path is required.");
    }
    return options;
}

void PrintHelp() {
    std::cout << "Usage: sus_to_json input.sus -o output.json\n";
    std::cout << "Options: --mirror --combo --combo-count --combo-beat N --no-pair --repository --base-score-id ID --base-difficulty-id N\n";
}

std::string ReadAllText(const std::string& path) {
    std::ifstream file(path, std::ios::binary);
    if (!file) {
        throw std::runtime_error("Failed to open input: " + path);
    }
    std::ostringstream buffer;
    buffer << file.rdbuf();
    return buffer.str();
}

void WriteText(const CliOptions& options, const std::string& text) {
    if (options.outputPath.empty()) {
        std::cout << text;
        return;
    }
    std::ofstream file(options.outputPath, std::ios::binary);
    if (!file) {
        throw std::runtime_error("Failed to open output: " + options.outputPath);
    }
    file << text;
}

} // namespace

int main(int argc, char** argv) {
    try {
        CliOptions options = ParseArgs(argc, argv);
        if (options.showHelp) {
            PrintHelp();
            return 0;
        }
        std::string sus = ReadAllText(options.inputPath);
        if (options.comboCountOnly) {
            WriteText(options, std::to_string(susjson::CalculateSusComboCount(sus, options.convert)));
            return 0;
        }
        WriteText(options, susjson::ConvertSusToMakerJson(sus, options.convert));
        return 0;
    } catch (const std::exception& ex) {
        std::cerr << ex.what() << "\n";
        return 1;
    }
}
