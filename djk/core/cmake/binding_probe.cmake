# One-source binding probe (spec docs/superpowers/specs/2026-12-20-one-source.md, "Proof", "One source", item 2).
# Under the identity binding {1,2,3,4} a mix-up of place index and player index is bit-equal, so no other test can see it. This block builds
# the core library, the signal box, the hand library and one test a second time against a generated pult_table.h whose binding is
# {2,1,4,3} and whose pad places are 2 and 4. The probe header lives in the build folder; only the targets below see it, so the normal
# build is not rebuilt. -DCYPHERDJ_BINDING_PROBE=OFF leaves the block out (then the probe job of train G turns it on).
option(CYPHERDJ_BINDING_PROBE "build and test the core against a permuted place binding" ON)
if(CYPHERDJ_BINDING_PROBE)
  set(BP_DIR ${CMAKE_CURRENT_BINARY_DIR}/binding_probe)
  set(BP_HEADER ${BP_DIR}/include/cypherdj/pult_table.h)
  file(GLOB BP_GENERATOR CONFIGURE_DEPENDS ${DJK}/contract/erzeuge_pult*.py)
  add_custom_command(OUTPUT ${BP_HEADER}
    COMMAND ${Python3_EXECUTABLE} ${CMAKE_CURRENT_SOURCE_DIR}/tests/binding_probe/make_binding_probe.py --out ${BP_DIR}
    DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/tests/binding_probe/make_binding_probe.py ${DJK}/contract/pult.json ${BP_GENERATOR}
    COMMENT "binding probe: pult_table.h with the binding {2,1,4,3} and the pad places 2, 4" VERBATIM)
  add_custom_target(binding_probe_header DEPENDS ${BP_HEADER})

  # the signal box (its sources are relative to its own folder)
  get_target_property(bp_sb_src cypherdj_stellwerk SOURCES)
  set(bp_sb_abs)
  foreach(s IN LISTS bp_sb_src)
    if(IS_ABSOLUTE ${s})
      list(APPEND bp_sb_abs ${s})
    else()
      list(APPEND bp_sb_abs ${CMAKE_CURRENT_SOURCE_DIR}/signalbox/${s})
    endif()
  endforeach()
  add_library(binding_probe_stellwerk STATIC ${bp_sb_abs})
  target_include_directories(binding_probe_stellwerk BEFORE PUBLIC ${BP_DIR}/include)
  target_include_directories(binding_probe_stellwerk PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/signalbox/include PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
  target_compile_options(binding_probe_stellwerk PRIVATE -Wall -Wextra -Wno-missing-field-initializers)
  add_dependencies(binding_probe_stellwerk binding_probe_header)

  # the hand library (it links the signal box publicly, so the probe needs its own copy)
  get_target_property(bp_hand_src cypherdj_hand SOURCES)
  add_library(binding_probe_hand STATIC ${bp_hand_src})
  target_include_directories(binding_probe_hand BEFORE PRIVATE ${BP_DIR}/include)
  target_include_directories(binding_probe_hand PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/hand/include
                             PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/hand/src ${CMAKE_CURRENT_SOURCE_DIR}/include)
  get_target_property(bp_hand_opt cypherdj_hand COMPILE_OPTIONS)
  if(bp_hand_opt)
    target_compile_options(binding_probe_hand PRIVATE ${bp_hand_opt})
  endif()
  target_link_libraries(binding_probe_hand PUBLIC binding_probe_stellwerk)

  # the core library
  add_library(binding_probe_kernbib STATIC ${KERN_QUELLEN} ${KERN_BUNGEE_QUELLE})
  target_include_directories(binding_probe_kernbib BEFORE PUBLIC ${BP_DIR}/include)
  target_include_directories(binding_probe_kernbib PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include ${DJK}/contract)
  if(CYPHERDJ_BUNGEE)
    target_compile_definitions(binding_probe_kernbib PUBLIC CYPHERDJ_BUNGEE=1)
    target_link_libraries(binding_probe_kernbib PUBLIC cypherdj::bungee)
  endif()
  target_link_libraries(binding_probe_kernbib PUBLIC PkgConfig::JACK Threads::Threads cypherdj::dsp binding_probe_stellwerk
                        cypherdj_dsp_messer binding_probe_hand PRIVATE cypherdj::toml cypherdj::json PkgConfig::CRYPTO PkgConfig::RUBBERBAND)
  target_compile_options(binding_probe_kernbib PRIVATE -Wall -Wextra)
  add_dependencies(binding_probe_kernbib binding_probe_header)
  add_dependencies(binding_probe_hand binding_probe_header)

  # the probe program: two parts, two ctest entries
  add_executable(test_binding_probe ${CMAKE_CURRENT_SOURCE_DIR}/tests/binding_probe/test_binding_probe.cpp)
  target_include_directories(test_binding_probe BEFORE PRIVATE ${BP_DIR}/include)
  target_include_directories(test_binding_probe PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests)
  target_link_libraries(test_binding_probe PRIVATE binding_probe_kernbib cypherdj::json cypherdj::toml)
  target_compile_definitions(test_binding_probe PRIVATE CYPHERDJ_DJK="${DJK}")
  add_test(NAME test_binding_probe COMMAND test_binding_probe --part routing)
  add_test(NAME test_binding_probe_reports COMMAND test_binding_probe --part reports)
  # steering decision K: until the steering instance has measured the probe's cost in the train E run, the normal core suite does not
  # depend on these entries. The label langsam keeps them out of suite core (alles.sh: ctest -LE 'langsam|pipewire|ruhig') and in
  # core-langsam; the label binding_probe lets the steering instance run them alone (ctest -L binding_probe).
  set_tests_properties(test_binding_probe test_binding_probe_reports PROPERTIES LABELS "langsam;binding_probe" TIMEOUT 300)
endif()
