# cypherdj-abgriff: read-only tap of the master ring for the live stream (see the header of tap_main.cpp). It enters the build
# through one include line in djk/core/CMakeLists.txt, so that large file is not touched otherwise.
add_executable(cypherdj-abgriff src/tools/tap_main.cpp)
target_link_libraries(cypherdj-abgriff PRIVATE cypherdj_kernbib)
target_compile_options(cypherdj-abgriff PRIVATE -Wall -Wextra)
add_test(NAME test_abgriff_probe COMMAND python3 ${CMAKE_CURRENT_SOURCE_DIR}/check/tap_probe.py $<TARGET_FILE:cypherdj-abgriff>)
# The probe holds hard time limits (500 +- 100 ms stall detection, 250 +- 100 ms resume) and fails under load, like
# test_setmitschnitt_probe: the stage core-ruhig of alles.sh runs it alone.
set_tests_properties(test_abgriff_probe PROPERTIES LABELS ruhig)
