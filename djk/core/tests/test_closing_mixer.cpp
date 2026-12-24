// Closing pins of the mixer send index and the duck streams (train G, one source).
#include "cypherdj/mixer.h"

#include <cstddef>

static_assert(cdj::mix_send_of_stream_send(0) == 2 && cdj::mix_send_of_stream_send(1) == 3,
              "closing pin: the stream sends fx/3, fx/4 are mixer sends 2 and 3 today");
static_assert(sizeof(cdj::DUCK_STROEME) / sizeof(cdj::DUCK_STROEME[0]) == 2 && cdj::DUCK_STROEME[0] == 2 && cdj::DUCK_STROEME[1] == 3,
              "closing pin: the duck acts on streams 2 and 3 today");
static_assert(cdj::MIX_SEND_OF_STREAM_SEND.size() == static_cast<std::size_t>(cdj::PULT_STREAM_SENDS) &&
                  cdj::MIX_SEND_OF_STREAM_SEND[0] == cdj::mix_send_of_stream_send(0) &&
                  cdj::MIX_SEND_OF_STREAM_SEND[1] == cdj::mix_send_of_stream_send(1),
              "closing pin: the audio-thread table equals the helper");
static_assert(cdj::MIX_SEND_OF_STREAM_SEND[0] == 2,
              "tripwire fx3-send-bus: mixer.cpp writes the FX3 group share into fx_l_[2]/fx_r_[2], the bus of stream send fx/3; a change of pult.json streams.send_targets must move that index (effect-unit model, phase 3)");

int main() { return 0; }
