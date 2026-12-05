# djk/link: cypherdj-link, the Ableton Link bridge. A separate program with its own build;
# nothing of it is linked into the core or the page (ctest kern_ohne_link guards that).
cmake_minimum_required(VERSION 3.25)
project(cypherdj_link LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE RelWithDebInfo)
endif()
set(DJK ${CMAKE_CURRENT_SOURCE_DIR}/..)

# The pinned library copy (header only, GPL-2.0-or-later) and its standalone asio.
add_library(cypherdj_link_ableton INTERFACE)
target_include_directories(cypherdj_link_ableton SYSTEM INTERFACE
  ${DJK}/third_party/link/include
  ${DJK}/third_party/link/modules/asio-standalone/asio/include)
target_compile_definitions(cypherdj_link_ableton INTERFACE LINK_PLATFORM_LINUX=1 LINK_PLATFORM_UNIX=1)
target_link_libraries(cypherdj_link_ableton INTERFACE atomic pthread)

enable_testing()
add_executable(test_uhrzeit tests/test_uhrzeit.cpp)
target_include_directories(test_uhrzeit PRIVATE src)
target_link_libraries(test_uhrzeit PRIVATE cypherdj_link_ableton)
target_compile_options(test_uhrzeit PRIVATE -Wall -Wextra -Werror)
add_test(NAME uhrzeit COMMAND test_uhrzeit)

# The pinned library's unicast sockets never share a port (local change of the copy, djk/third_party/link/cypherdj-unicast-noreuse.patch).
add_executable(test_unicast_ports tests/test_unicast_ports.cpp)
target_link_libraries(test_unicast_ports PRIVATE cypherdj_link_ableton)
target_compile_options(test_unicast_ports PRIVATE -Wall -Wextra -Werror)
add_test(NAME unicast_ports COMMAND test_unicast_ports)

# The core and the page never name the library (headers, namespace or copy path; the word "ableton" alone is a protection tag in the page).
add_test(NAME kern_ohne_link COMMAND sh -c
  "! grep -rIlE 'ableton/|ableton::|third_party/link' --exclude-dir=node_modules ${DJK}/core/src ${DJK}/core/include ${DJK}/core/CMakeLists.txt ${DJK}/third_party/CMakeLists.txt ${DJK}/ui --include=*.cpp --include=*.h --include=*.txt --include=*.ts --include=*.js")

# The bridge's logic against the stand-in session; the tempo map of the core builds the /uhr stream.
add_executable(test_bridge tests/test_bridge.cpp src/bridge.cpp ${DJK}/core/src/clock.cpp)
target_include_directories(test_bridge PRIVATE src ${DJK}/core/include)
target_compile_options(test_bridge PRIVATE -Wall -Wextra -Werror)
add_test(NAME bridge COMMAND test_bridge)

# The program: the bridge's logic, its channels and the real session. The OSC codec is the core's own file.
add_executable(cypherdj-link src/main.cpp src/channel.cpp src/bridge.cpp src/link_session.cpp ${DJK}/core/src/osc.cpp)
target_include_directories(cypherdj-link PRIVATE src ${DJK}/core/include ${DJK}/contract)
target_link_libraries(cypherdj-link PRIVATE cypherdj_link_ableton)
target_compile_options(cypherdj-link PRIVATE -Wall -Wextra -Werror)
add_test(NAME channel COMMAND python3 -m pytest -q ${CMAKE_CURRENT_SOURCE_DIR}/tests/test_channel.py)
set_tests_properties(channel PROPERTIES ENVIRONMENT "BRUECKE=$<TARGET_FILE:cypherdj-link>")
