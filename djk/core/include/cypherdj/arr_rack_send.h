// Strudel machine W2-G (ADR 024, Sends): the stream send share of a `strom` track on its way to the DJ channel pairs. A kit stream writes its per-hit room / delay share into fixed send buffers of the
// source buffers (Erzeuger::block, Quellpuffer::snd); the sink of the strom tracks hands them out (ArrSenke::send); the fader loop of the track strip (Arrangement::mischen_spur) takes the very gains
// of the dry stream (fader, pan, mute/solo fade) and the group chain (rack_teilen), and adds the result into the pair of the DJ channel the track leads into (send 0 = fx/3 room, 1 = fx/4 delay).
// The core weights the pairs with the container module weight and hands them to the Mixer (Mixer::rack_send_eingang_l/r), which applies trim, fader and crossfader weight.
// The share does not pass the insert chain, the filter, the EQ or the kill of the track, and it has no delay compensation (ADR 024, residuals).
// Real-time: fixed arrays, no allocation. The pairs are zeroed lazily by the first writer of a block; mischen() clears the flags.
#pragma once

#include <cstring>

#include "cypherdj/arr_konst.h"
#include "cypherdj/pult_table.h"

namespace cdj {

constexpr int ARR_RACK_SENDS = PULT_STREAM_SENDS;                  // = ERZ_SENDS: 0 = room (fx/3), 1 = delay (fx/4)
constexpr int ARR_RACK_DJ = PULT_PLACES;           // = Arrangement::DJ_KANAELE (static_assert `rack-send-places` in arr_rack_send.cpp)

struct ArrRackSend {
  float* l[ARR_RACK_DJ][ARR_RACK_SENDS] = {};      // the pairs the core hands over (dj_rack_ausgang); null: no pair, the share is dropped
  float* r[ARR_RACK_DJ][ARR_RACK_SENDS] = {};
  bool da[ARR_RACK_DJ][ARR_RACK_SENDS] = {};       // the pair received a share in this block
  float x_l[ARR_RACK_SENDS][ARR_BLOCK];            // the share of the track in work after its fader, pan and mute/solo fade (scratch of mischen_spur)
  float x_r[ARR_RACK_SENDS][ARR_BLOCK];
  void neuer_block() noexcept { std::memset(da, 0, sizeof da); }
  void zeiger_loeschen() noexcept { std::memset(l, 0, sizeof l); std::memset(r, 0, sizeof r); }   // the pairs of dj_rack_ausgang are good for one block
};

}  // namespace cdj
