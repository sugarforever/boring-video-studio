#ifndef NARRATION_RAPIDFUZZ_H
#define NARRATION_RAPIDFUZZ_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/// Levenshtein distance over opaque token IDs. Returns cutoff + 1 when the
/// distance exceeds the budget. The input ranges are borrowed during the call.
int32_t narration_token_distance(const uint32_t *expected, int32_t expected_count,
                                 const uint32_t *spoken, int32_t spoken_count,
                                 int32_t cutoff);

#ifdef __cplusplus
}
#endif

#endif
