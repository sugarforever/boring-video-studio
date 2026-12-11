#include "CRapidFuzz.h"

#include <rapidfuzz/distance/Levenshtein.hpp>

int32_t narration_token_distance(const uint32_t *expected, int32_t expected_count,
                                 const uint32_t *spoken, int32_t spoken_count,
                                 int32_t cutoff)
{
    if (!expected_count) return spoken_count <= cutoff ? spoken_count : cutoff + 1;
    if (!spoken_count) return expected_count <= cutoff ? expected_count : cutoff + 1;
    return static_cast<int32_t>(rapidfuzz::levenshtein_distance(
        expected, expected + expected_count, spoken, spoken + spoken_count, {1, 1, 1}, cutoff));
}
