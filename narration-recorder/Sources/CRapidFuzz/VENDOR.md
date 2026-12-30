# RapidFuzz C++

This target vendors the unmodified headers needed by the Levenshtein C bridge
from [RapidFuzz C++](https://github.com/rapidfuzz/rapidfuzz-cpp) at commit
`16597f471dfd8029357140f21379f6d74782c794`. The MIT license is in
`vendor/LICENSE`. The headers are committed so a local SwiftPM build does not
need a network request or an installed system library.
