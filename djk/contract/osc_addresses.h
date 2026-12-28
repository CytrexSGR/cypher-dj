// ERZEUGT von djk/contract/generate_osc.py aus djk/contract/osc.json. Nicht von Hand ändern.
// Vertrag: docs/architecture/INTERFACES.md, Version 1. Prüfung: python3 djk/contract/check_osc.py
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <string_view>

namespace cypherdj::osc {

inline constexpr int vertrag = 1;

enum class Richtung : std::uint8_t { an_kern, vom_kern, von_notbahn };

struct Adresse {
  std::string_view pfad;
  std::string_view typen;
  Richtung richtung;
  bool nur_pruefmodus;
  std::size_t felder;
};

// §4.1 /k/hallo ,sii
inline constexpr Adresse k_hallo{"/k/hallo", ",sii", Richtung::an_kern, false, 3};
static_assert(k_hallo.typen.size() - 1 == k_hallo.felder);
// §4.1 /k/tschuess ,s
inline constexpr Adresse k_tschuess{"/k/tschuess", ",s", Richtung::an_kern, false, 1};
static_assert(k_tschuess.typen.size() - 1 == k_tschuess.felder);
// §4.1 /k/willkommen ,iihdds
inline constexpr Adresse k_willkommen{"/k/willkommen", ",iihdds", Richtung::vom_kern, false, 6};
static_assert(k_willkommen.typen.size() - 1 == k_willkommen.felder);
// §4.2 /k/set/neu ,hsd
inline constexpr Adresse k_set_neu{"/k/set/neu", ",hsd", Richtung::an_kern, false, 3};
static_assert(k_set_neu.typen.size() - 1 == k_set_neu.felder);
// §4.2 /k/taktart ,hsi
inline constexpr Adresse k_taktart{"/k/taktart", ",hsi", Richtung::an_kern, false, 3};
static_assert(k_taktart.typen.size() - 1 == k_taktart.felder);
// §4.2 /k/tempo/rampe ,hsddd
inline constexpr Adresse k_tempo_rampe{"/k/tempo/rampe", ",hsddd", Richtung::an_kern, false, 5};
static_assert(k_tempo_rampe.typen.size() - 1 == k_tempo_rampe.felder);
// §4.2 /k/storno ,hsh
inline constexpr Adresse k_storno{"/k/storno", ",hsh", Richtung::an_kern, false, 3};
static_assert(k_storno.typen.size() - 1 == k_storno.felder);
// §4.3 /k/teil ,hssisddfiiss
inline constexpr Adresse k_teil{"/k/teil", ",hssisddfiiss", Richtung::an_kern, false, 12};
static_assert(k_teil.typen.size() - 1 == k_teil.felder);
// §4.3 /k/abbruch ,hsss
inline constexpr Adresse k_abbruch{"/k/abbruch", ",hsss", Richtung::an_kern, false, 4};
static_assert(k_abbruch.typen.size() - 1 == k_abbruch.felder);
// §4.4 /k/deck/laden ,hsisdii
inline constexpr Adresse k_deck_laden{"/k/deck/laden", ",hsisdii", Richtung::an_kern, false, 7};
static_assert(k_deck_laden.typen.size() - 1 == k_deck_laden.felder);
// §4.4 /k/deck/entladen ,hsi
inline constexpr Adresse k_deck_entladen{"/k/deck/entladen", ",hsi", Richtung::an_kern, false, 3};
static_assert(k_deck_entladen.typen.size() - 1 == k_deck_entladen.felder);
// §4.4 /k/deck/start ,hssssiddi
inline constexpr Adresse k_deck_start{"/k/deck/start", ",hssssiddi", Richtung::an_kern, false, 9};
static_assert(k_deck_start.typen.size() - 1 == k_deck_start.felder);
// §4.4 /k/deck/stopp ,hssssidi
inline constexpr Adresse k_deck_stopp{"/k/deck/stopp", ",hssssidi", Richtung::an_kern, false, 8};
static_assert(k_deck_stopp.typen.size() - 1 == k_deck_stopp.felder);
// §4.4 /k/deck/loop ,hssssiddid
inline constexpr Adresse k_deck_loop{"/k/deck/loop", ",hssssiddid", Richtung::an_kern, false, 10};
static_assert(k_deck_loop.typen.size() - 1 == k_deck_loop.felder);
// §4.4 /k/deck/loop_laenge ,hssssidddid
inline constexpr Adresse k_deck_loop_laenge{"/k/deck/loop_laenge", ",hssssidddid", Richtung::an_kern, false, 11};
static_assert(k_deck_loop_laenge.typen.size() - 1 == k_deck_loop_laenge.felder);
// §4.4 /k/deck/roll ,hssssiddiid
inline constexpr Adresse k_deck_roll{"/k/deck/roll", ",hssssiddiid", Richtung::an_kern, false, 11};
static_assert(k_deck_roll.typen.size() - 1 == k_deck_roll.felder);
// §4.4 /k/deck/sprung ,hssssiddid
inline constexpr Adresse k_deck_sprung{"/k/deck/sprung", ",hssssiddid", Richtung::an_kern, false, 10};
static_assert(k_deck_sprung.typen.size() - 1 == k_deck_sprung.felder);
// §4.4 /k/deck/hotcue ,hssssidiid
inline constexpr Adresse k_deck_hotcue{"/k/deck/hotcue", ",hssssidiid", Richtung::an_kern, false, 10};
static_assert(k_deck_hotcue.typen.size() - 1 == k_deck_hotcue.felder);
// §4.4 /k/deck/hotcue_setzen ,hsiid
inline constexpr Adresse k_deck_hotcue_setzen{"/k/deck/hotcue_setzen", ",hsiid", Richtung::an_kern, false, 5};
static_assert(k_deck_hotcue_setzen.typen.size() - 1 == k_deck_hotcue_setzen.felder);
// §4.4 /k/deck/scrub ,hsiid
inline constexpr Adresse k_deck_scrub{"/k/deck/scrub", ",hsiid", Richtung::an_kern, false, 5};
static_assert(k_deck_scrub.typen.size() - 1 == k_deck_scrub.felder);
// §4.4 /k/deck/raster ,hsisdii
inline constexpr Adresse k_deck_raster{"/k/deck/raster", ",hsisdii", Richtung::an_kern, false, 7};
static_assert(k_deck_raster.typen.size() - 1 == k_deck_raster.felder);
// §4.4 /k/deck/slip ,hsii
inline constexpr Adresse k_deck_slip{"/k/deck/slip", ",hsii", Richtung::an_kern, false, 4};
static_assert(k_deck_slip.typen.size() - 1 == k_deck_slip.felder);
// §4.4 /k/deck/basis_tausch ,hsidid
inline constexpr Adresse k_deck_basis_tausch{"/k/deck/basis_tausch", ",hsidid", Richtung::an_kern, false, 6};
static_assert(k_deck_basis_tausch.typen.size() - 1 == k_deck_basis_tausch.felder);
// §4.5 /k/hoerschein ,hsssssddddfff
inline constexpr Adresse k_hoerschein{"/k/hoerschein", ",hsssssddddfff", Richtung::an_kern, false, 13};
static_assert(k_hoerschein.typen.size() - 1 == k_hoerschein.felder);
// §4.5 /k/hoerschein/weg ,hss
inline constexpr Adresse k_hoerschein_weg{"/k/hoerschein/weg", ",hss", Richtung::an_kern, false, 3};
static_assert(k_hoerschein_weg.typen.size() - 1 == k_hoerschein_weg.felder);
// §4.6 /k/schuss ,hsdsiiifi
inline constexpr Adresse k_schuss{"/k/schuss", ",hsdsiiifi", Richtung::an_kern, false, 9};
static_assert(k_schuss.typen.size() - 1 == k_schuss.felder);
// §4.3 /k/hand/frei ,hss
inline constexpr Adresse k_hand_frei{"/k/hand/frei", ",hss", Richtung::an_kern, false, 3};
static_assert(k_hand_frei.typen.size() - 1 == k_hand_frei.felder);
// §4.3 /k/hand/stellung ,hssf
inline constexpr Adresse k_hand_stellung{"/k/hand/stellung", ",hssf", Richtung::an_kern, false, 4};
static_assert(k_hand_stellung.typen.size() - 1 == k_hand_stellung.felder);
// §4.3 /k/hand/shown ,hssf
inline constexpr Adresse k_hand_shown{"/k/hand/shown", ",hssf", Richtung::an_kern, false, 4};
static_assert(k_hand_shown.typen.size() - 1 == k_hand_shown.felder);
// §4.7 /k/ki/stopp ,hs
inline constexpr Adresse k_ki_stopp{"/k/ki/stopp", ",hs", Richtung::an_kern, false, 2};
static_assert(k_ki_stopp.typen.size() - 1 == k_ki_stopp.felder);
// §4.7 /k/ki/frei ,hs
inline constexpr Adresse k_ki_frei{"/k/ki/frei", ",hs", Richtung::an_kern, false, 2};
static_assert(k_ki_frei.typen.size() - 1 == k_ki_frei.felder);
// §4.7 /k/ki/spur ,hss
inline constexpr Adresse k_ki_spur{"/k/ki/spur", ",hss", Richtung::an_kern, false, 3};
static_assert(k_ki_spur.typen.size() - 1 == k_ki_spur.felder);
// §4.7 /k/ki/stufe ,hsi
inline constexpr Adresse k_ki_stufe{"/k/ki/stufe", ",hsi", Richtung::an_kern, false, 3};
static_assert(k_ki_stufe.typen.size() - 1 == k_ki_stufe.felder);
// §4.7 /k/vorschlag_kanal ,hss
inline constexpr Adresse k_vorschlag_kanal{"/k/vorschlag_kanal", ",hss", Richtung::an_kern, false, 3};
static_assert(k_vorschlag_kanal.typen.size() - 1 == k_vorschlag_kanal.felder);
// §4.7 /k/led ,hssi
inline constexpr Adresse k_led{"/k/led", ",hssi", Richtung::an_kern, false, 4};
static_assert(k_led.typen.size() - 1 == k_led.felder);
// §4.7 /k/kiste ,hs
inline constexpr Adresse k_kiste{"/k/kiste", ",hs", Richtung::an_kern, false, 2};
static_assert(k_kiste.typen.size() - 1 == k_kiste.felder);
// §4.7 /k/mapping ,hss
inline constexpr Adresse k_mapping{"/k/mapping", ",hss", Richtung::an_kern, false, 3};
static_assert(k_mapping.typen.size() - 1 == k_mapping.felder);
// §4.7 /k/lernen ,hsi
inline constexpr Adresse k_lernen{"/k/lernen", ",hsi", Richtung::an_kern, false, 3};
static_assert(k_lernen.typen.size() - 1 == k_lernen.felder);
// §4.7 /k/live/tasten ,hsi
inline constexpr Adresse k_live_tasten{"/k/live/tasten", ",hsi", Richtung::an_kern, false, 3};
static_assert(k_live_tasten.typen.size() - 1 == k_live_tasten.felder);
// §4.7 /k/live/klick ,hsidi
inline constexpr Adresse k_live_klick{"/k/live/klick", ",hsidi", Richtung::an_kern, false, 5};
static_assert(k_live_klick.typen.size() - 1 == k_live_klick.felder);
// §4.7 /k/live/pads ,hsii
inline constexpr Adresse k_live_pads{"/k/live/pads", ",hsii", Richtung::an_kern, false, 4};
static_assert(k_live_pads.typen.size() - 1 == k_live_pads.felder);
// §4.7 /k/latenz ,hssi
inline constexpr Adresse k_latenz{"/k/latenz", ",hssi", Richtung::an_kern, false, 4};
static_assert(k_latenz.typen.size() - 1 == k_latenz.felder);
// §4.8 /erz/strom ,hsis
inline constexpr Adresse erz_strom{"/erz/strom", ",hsis", Richtung::an_kern, false, 4};
static_assert(erz_strom.typen.size() - 1 == erz_strom.felder);
// §4.8 /erz/fenster ,iiiiddh
inline constexpr Adresse erz_fenster{"/erz/fenster", ",iiiiddh", Richtung::an_kern, false, 7};
static_assert(erz_fenster.typen.size() - 1 == erz_fenster.felder);
// §4.8 /erz/ev ,iiiiddf
inline constexpr Adresse erz_ev{"/erz/ev", ",iiiiddf", Richtung::an_kern, false, 7};
static_assert(erz_ev.typen.size() - 1 == erz_ev.felder);
// §4.8 /erz/cc ,iiidf
inline constexpr Adresse erz_cc{"/erz/cc", ",iiidf", Richtung::an_kern, false, 5};
static_assert(erz_cc.typen.size() - 1 == erz_cc.felder);
// §4.8 /erz/pad ,iif
inline constexpr Adresse erz_pad{"/erz/pad", ",iif", Richtung::an_kern, false, 3};
static_assert(erz_pad.typen.size() - 1 == erz_pad.felder);
// §4.9 /k/loop/rec ,hsiss
inline constexpr Adresse k_loop_rec{"/k/loop/rec", ",hsiss", Richtung::an_kern, false, 5};
static_assert(k_loop_rec.typen.size() - 1 == k_loop_rec.felder);
// §4.9 /k/loop/rec_ende ,hss
inline constexpr Adresse k_loop_rec_ende{"/k/loop/rec_ende", ",hss", Richtung::an_kern, false, 3};
static_assert(k_loop_rec_ende.typen.size() - 1 == k_loop_rec_ende.felder);
// §4.10 /k/fx ,hsiidddddi
inline constexpr Adresse k_fx{"/k/fx", ",hsiidddddi", Richtung::an_kern, false, 10};
static_assert(k_fx.typen.size() - 1 == k_fx.felder);
// §4.10 /k/fx/zuweisung ,hsisi
inline constexpr Adresse k_fx_zuweisung{"/k/fx/zuweisung", ",hsisi", Richtung::an_kern, false, 5};
static_assert(k_fx_zuweisung.typen.size() - 1 == k_fx_zuweisung.felder);
// §4.10 /k/fx/routing ,hsi
inline constexpr Adresse k_fx_routing{"/k/fx/routing", ",hsi", Richtung::an_kern, false, 3};
static_assert(k_fx_routing.typen.size() - 1 == k_fx_routing.felder);
// §4.10 /k/container/quelle ,hsii
inline constexpr Adresse k_container_quelle{"/k/container/quelle", ",hsii", Richtung::an_kern, false, 4};
static_assert(k_container_quelle.typen.size() - 1 == k_container_quelle.felder);
// §4.10 /k/container/input ,hsiiii
inline constexpr Adresse k_container_input{"/k/container/input", ",hsiiii", Richtung::an_kern, false, 6};
static_assert(k_container_input.typen.size() - 1 == k_container_input.felder);
// §4.14 /k/ext/clock ,hsii
inline constexpr Adresse k_ext_clock{"/k/ext/clock", ",hsii", Richtung::an_kern, false, 4};
static_assert(k_ext_clock.typen.size() - 1 == k_ext_clock.felder);
// §4.14 /k/ext/run ,hsii
inline constexpr Adresse k_ext_run{"/k/ext/run", ",hsii", Richtung::an_kern, false, 4};
static_assert(k_ext_run.typen.size() - 1 == k_ext_run.felder);
// §4.14 /k/ext/lead ,hsii
inline constexpr Adresse k_ext_lead{"/k/ext/lead", ",hsii", Richtung::an_kern, false, 4};
static_assert(k_ext_lead.typen.size() - 1 == k_ext_lead.felder);
// §4.14 /k/ext/probe ,hsiiiii
inline constexpr Adresse k_ext_probe{"/k/ext/probe", ",hsiiiii", Richtung::an_kern, false, 7};
static_assert(k_ext_probe.typen.size() - 1 == k_ext_probe.felder);
// §4.10 /k/kanal/graph ,hsss
inline constexpr Adresse k_kanal_graph{"/k/kanal/graph", ",hsss", Richtung::an_kern, false, 4};
static_assert(k_kanal_graph.typen.size() - 1 == k_kanal_graph.felder);
// §4.10 /k/graph/frage ,hs
inline constexpr Adresse k_graph_frage{"/k/graph/frage", ",hs", Richtung::an_kern, false, 2};
static_assert(k_graph_frage.typen.size() - 1 == k_graph_frage.felder);
// §4.11 /k/arr/laden ,hsi
inline constexpr Adresse k_arr_laden{"/k/arr/laden", ",hsi", Richtung::an_kern, false, 3};
static_assert(k_arr_laden.typen.size() - 1 == k_arr_laden.felder);
// §4.11 /k/arr/laden_ab ,hsid
inline constexpr Adresse k_arr_laden_ab{"/k/arr/laden_ab", ",hsid", Richtung::an_kern, false, 4};
static_assert(k_arr_laden_ab.typen.size() - 1 == k_arr_laden_ab.felder);
// §4.11 /k/arr/start ,hsdi
inline constexpr Adresse k_arr_start{"/k/arr/start", ",hsdi", Richtung::an_kern, false, 4};
static_assert(k_arr_start.typen.size() - 1 == k_arr_start.felder);
// §4.11 /k/arr/stopp ,hsi
inline constexpr Adresse k_arr_stopp{"/k/arr/stopp", ",hsi", Richtung::an_kern, false, 3};
static_assert(k_arr_stopp.typen.size() - 1 == k_arr_stopp.felder);
// §4.11 /k/arr/loop ,hsidd
inline constexpr Adresse k_arr_loop{"/k/arr/loop", ",hsidd", Richtung::an_kern, false, 5};
static_assert(k_arr_loop.typen.size() - 1 == k_arr_loop.felder);
// §4.11 /k/arr/metronom ,hsifi
inline constexpr Adresse k_arr_metronom{"/k/arr/metronom", ",hsifi", Richtung::an_kern, false, 5};
static_assert(k_arr_metronom.typen.size() - 1 == k_arr_metronom.felder);
// §4.11 /k/arr/tempo_karte ,hsi
inline constexpr Adresse k_arr_tempo_karte{"/k/arr/tempo_karte", ",hsi", Richtung::an_kern, false, 3};
static_assert(k_arr_tempo_karte.typen.size() - 1 == k_arr_tempo_karte.felder);
// §4.11 /k/arr/freeze ,hsiddi
inline constexpr Adresse k_arr_freeze{"/k/arr/freeze", ",hsiddi", Richtung::an_kern, false, 6};
static_assert(k_arr_freeze.typen.size() - 1 == k_arr_freeze.felder);
// §4.11 /k/arr/abgriff ,hsiiiddi
inline constexpr Adresse k_arr_abgriff{"/k/arr/abgriff", ",hsiiiddi", Richtung::an_kern, false, 8};
static_assert(k_arr_abgriff.typen.size() - 1 == k_arr_abgriff.felder);
// §4.11 /k/arr/export_lauf ,hssdd
inline constexpr Adresse k_arr_export_lauf{"/k/arr/export_lauf", ",hssdd", Richtung::an_kern, false, 5};
static_assert(k_arr_export_lauf.typen.size() - 1 == k_arr_export_lauf.felder);
// §4.11 /k/arr/ins_host ,hsii
inline constexpr Adresse k_arr_ins_host{"/k/arr/ins_host", ",hsii", Richtung::an_kern, false, 4};
static_assert(k_arr_ins_host.typen.size() - 1 == k_arr_ins_host.felder);
// §4.11 /k/arr/ins_mess ,hsi
inline constexpr Adresse k_arr_ins_mess{"/k/arr/ins_mess", ",hsi", Richtung::an_kern, false, 3};
static_assert(k_arr_ins_mess.typen.size() - 1 == k_arr_ins_mess.felder);
// §4.13 /k/scope/tap ,hsiiiii
inline constexpr Adresse k_scope_tap{"/k/scope/tap", ",hsiiiii", Richtung::an_kern, false, 7};
static_assert(k_scope_tap.typen.size() - 1 == k_scope_tap.felder);
// §4.11 /k/arr/auto ,hsisi
inline constexpr Adresse k_arr_auto{"/k/arr/auto", ",hsisi", Richtung::an_kern, false, 5};
static_assert(k_arr_auto.typen.size() - 1 == k_arr_auto.felder);
// §4.11 /k/arr/arm ,hsiii
inline constexpr Adresse k_arr_arm{"/k/arr/arm", ",hsiii", Richtung::an_kern, false, 5};
static_assert(k_arr_arm.typen.size() - 1 == k_arr_arm.felder);
// §4.11 /k/arr/note ,hsiii
inline constexpr Adresse k_arr_note{"/k/arr/note", ",hsiii", Richtung::an_kern, false, 5};
static_assert(k_arr_note.typen.size() - 1 == k_arr_note.felder);
// §4.11 /k/arr/roll ,hsiiiddf
inline constexpr Adresse k_arr_roll{"/k/arr/roll", ",hsiiiddf", Richtung::an_kern, false, 8};
static_assert(k_arr_roll.typen.size() - 1 == k_arr_roll.felder);
// §4.11 /k/arr/stift ,hsiiiif
inline constexpr Adresse k_arr_stift{"/k/arr/stift", ",hsiiiif", Richtung::an_kern, false, 7};
static_assert(k_arr_stift.typen.size() - 1 == k_arr_stift.felder);
// §4.11 /k/arr/zelle_start ,hssidd
inline constexpr Adresse k_arr_zelle_start{"/k/arr/zelle_start", ",hssidd", Richtung::an_kern, false, 6};
static_assert(k_arr_zelle_start.typen.size() - 1 == k_arr_zelle_start.felder);
// §4.11 /k/arr/zelle_stopp ,hssd
inline constexpr Adresse k_arr_zelle_stopp{"/k/arr/zelle_stopp", ",hssd", Richtung::an_kern, false, 4};
static_assert(k_arr_zelle_stopp.typen.size() - 1 == k_arr_zelle_stopp.felder);
// §4.11 /k/arr/zelle_verwerfen ,hssd
inline constexpr Adresse k_arr_zelle_verwerfen{"/k/arr/zelle_verwerfen", ",hssd", Richtung::an_kern, false, 4};
static_assert(k_arr_zelle_verwerfen.typen.size() - 1 == k_arr_zelle_verwerfen.felder);
// §4.11 /k/arr/geraet_wert ,hssif
inline constexpr Adresse k_arr_geraet_wert{"/k/arr/geraet_wert", ",hssif", Richtung::an_kern, false, 5};
static_assert(k_arr_geraet_wert.typen.size() - 1 == k_arr_geraet_wert.felder);
// §4.11 /k/arr/geraet_wert_start ,hssifd
inline constexpr Adresse k_arr_geraet_wert_start{"/k/arr/geraet_wert_start", ",hssifd", Richtung::an_kern, false, 6};
static_assert(k_arr_geraet_wert_start.typen.size() - 1 == k_arr_geraet_wert_start.felder);
// §4.12 /k/rec/spur ,hsiiiii
inline constexpr Adresse k_rec_spur{"/k/rec/spur", ",hsiiiii", Richtung::an_kern, false, 7};
static_assert(k_rec_spur.typen.size() - 1 == k_rec_spur.felder);
// §4.12 /k/rec/start ,hsiiii
inline constexpr Adresse k_rec_start{"/k/rec/start", ",hsiiii", Richtung::an_kern, false, 6};
static_assert(k_rec_start.typen.size() - 1 == k_rec_start.felder);
// §4.12 /k/rec/stopp ,hs
inline constexpr Adresse k_rec_stopp{"/k/rec/stopp", ",hs", Richtung::an_kern, false, 2};
static_assert(k_rec_stopp.typen.size() - 1 == k_rec_stopp.felder);
// §4.8 /erz/quittung ,iiiiiiii
inline constexpr Adresse erz_quittung{"/erz/quittung", ",iiiiiiii", Richtung::vom_kern, false, 8};
static_assert(erz_quittung.typen.size() - 1 == erz_quittung.felder);
// §5.1 /q ,hsihds
inline constexpr Adresse q{"/q", ",hsihds", Richtung::vom_kern, false, 6};
static_assert(q.typen.size() - 1 == q.felder);
// §5.1 /q/stand ,hsihds
inline constexpr Adresse q_stand{"/q/stand", ",hsihds", Richtung::vom_kern, false, 6};
static_assert(q_stand.typen.size() - 1 == q_stand.felder);
// §5.2 /uhr ,hhddd
inline constexpr Adresse uhr{"/uhr", ",hhddd", Richtung::vom_kern, false, 5};
static_assert(uhr.typen.size() - 1 == uhr.felder);
// §5.3 /takt ,iihdd
inline constexpr Adresse takt{"/takt", ",iihdd", Richtung::vom_kern, false, 5};
static_assert(takt.typen.size() - 1 == takt.felder);
// §5.4 /zustand/kern ,iihiiiiiiiih
inline constexpr Adresse zustand_kern{"/zustand/kern", ",iihiiiiiiiih", Richtung::vom_kern, false, 12};
static_assert(zustand_kern.typen.size() - 1 == zustand_kern.felder);
// §5.5 /zustand/deck ,iisdidddfiifii
inline constexpr Adresse zustand_deck{"/zustand/deck", ",iisdidddfiifii", Richtung::vom_kern, false, 14};
static_assert(zustand_deck.typen.size() - 1 == zustand_deck.felder);
// §5.5c /zustand/komp ,sf
inline constexpr Adresse zustand_komp{"/zustand/komp", ",sf", Richtung::vom_kern, false, 2};
static_assert(zustand_komp.typen.size() - 1 == zustand_komp.felder);
// §5.5d /zustand/mix ,sfffff
inline constexpr Adresse zustand_mix{"/zustand/mix", ",sfffff", Richtung::vom_kern, false, 6};
static_assert(zustand_mix.typen.size() - 1 == zustand_mix.felder);
// §5.5f /e/ins_gr ,sf
inline constexpr Adresse e_ins_gr{"/e/ins_gr", ",sf", Richtung::vom_kern, false, 2};
static_assert(e_ins_gr.typen.size() - 1 == e_ins_gr.felder);
// §5.5g /e/stufe_pegel ,sff
inline constexpr Adresse e_stufe_pegel{"/e/stufe_pegel", ",sff", Richtung::vom_kern, false, 3};
static_assert(e_stufe_pegel.typen.size() - 1 == e_stufe_pegel.felder);
// §5.5h /e/graph_late ,ii
inline constexpr Adresse e_graph_late{"/e/graph_late", ",ii", Richtung::vom_kern, false, 2};
static_assert(e_graph_late.typen.size() - 1 == e_graph_late.felder);
// §5.5i /zustand/chain ,siiifiif
inline constexpr Adresse zustand_chain{"/zustand/chain", ",siiifiif", Richtung::vom_kern, false, 8};
static_assert(zustand_chain.typen.size() - 1 == zustand_chain.felder);
// §5.5j /e/chain_overload ,siff
inline constexpr Adresse e_chain_overload{"/e/chain_overload", ",siff", Richtung::vom_kern, false, 4};
static_assert(e_chain_overload.typen.size() - 1 == e_chain_overload.felder);
// §5.5e /zustand/spektrum ,sis
inline constexpr Adresse zustand_spektrum{"/zustand/spektrum", ",sis", Richtung::vom_kern, false, 3};
static_assert(zustand_spektrum.typen.size() - 1 == zustand_spektrum.felder);
// §5.6 /pegel ,sfffffff
inline constexpr Adresse pegel{"/pegel", ",sfffffff", Richtung::vom_kern, false, 8};
static_assert(pegel.typen.size() - 1 == pegel.felder);
// §5.7 /e/regler ,sfshd
inline constexpr Adresse e_regler{"/e/regler", ",sfshd", Richtung::vom_kern, false, 5};
static_assert(e_regler.typen.size() - 1 == e_regler.felder);
// §5.8 /e/hand ,sfhd
inline constexpr Adresse e_hand{"/e/hand", ",sfhd", Richtung::vom_kern, false, 4};
static_assert(e_hand.typen.size() - 1 == e_hand.felder);
// §5.8 /e/taste ,sihd
inline constexpr Adresse e_taste{"/e/taste", ",sihd", Richtung::vom_kern, false, 4};
static_assert(e_taste.typen.size() - 1 == e_taste.felder);
// §5.8 /e/note ,iiihd
inline constexpr Adresse e_note{"/e/note", ",iiihd", Richtung::vom_kern, false, 5};
static_assert(e_note.typen.size() - 1 == e_note.felder);
// §5.8 /e/pad ,iiiiiihd
inline constexpr Adresse e_pad{"/e/pad", ",iiiiiihd", Richtung::vom_kern, false, 8};
static_assert(e_pad.typen.size() - 1 == e_pad.felder);
// §5.8 /e/seitenziel ,siihd
inline constexpr Adresse e_seitenziel{"/e/seitenziel", ",siihd", Richtung::vom_kern, false, 5};
static_assert(e_seitenziel.typen.size() - 1 == e_seitenziel.felder);
// §5.8 /e/gelernt ,hiiiii
inline constexpr Adresse e_gelernt{"/e/gelernt", ",hiiiii", Richtung::vom_kern, false, 6};
static_assert(e_gelernt.typen.size() - 1 == e_gelernt.felder);
// §5.9 /e/geladen ,isdiih
inline constexpr Adresse e_geladen{"/e/geladen", ",isdiih", Richtung::vom_kern, false, 6};
static_assert(e_geladen.typen.size() - 1 == e_geladen.felder);
// §5.9 /e/halter ,sshd
inline constexpr Adresse e_halter{"/e/halter", ",sshd", Richtung::vom_kern, false, 4};
static_assert(e_halter.typen.size() - 1 == e_halter.felder);
// §5.9 /e/invariante ,ssihd
inline constexpr Adresse e_invariante{"/e/invariante", ",ssihd", Richtung::vom_kern, false, 5};
static_assert(e_invariante.typen.size() - 1 == e_invariante.felder);
// §5.9 /e/rueckfall ,iidddh
inline constexpr Adresse e_rueckfall{"/e/rueckfall", ",iidddh", Richtung::vom_kern, false, 6};
static_assert(e_rueckfall.typen.size() - 1 == e_rueckfall.felder);
// §5.9 /e/frist ,iddh
inline constexpr Adresse e_frist{"/e/frist", ",iddh", Richtung::vom_kern, false, 4};
static_assert(e_frist.typen.size() - 1 == e_frist.felder);
// §5.9 /e/luecke ,hii
inline constexpr Adresse e_luecke{"/e/luecke", ",hii", Richtung::vom_kern, false, 3};
static_assert(e_luecke.typen.size() - 1 == e_luecke.felder);
// §5.9 /e/quantum ,iih
inline constexpr Adresse e_quantum{"/e/quantum", ",iih", Richtung::vom_kern, false, 3};
static_assert(e_quantum.typen.size() - 1 == e_quantum.felder);
// §5.9 /e/raster ,isdfh
inline constexpr Adresse e_raster{"/e/raster", ",isdfh", Richtung::vom_kern, false, 5};
static_assert(e_raster.typen.size() - 1 == e_raster.felder);
// §5.9 /e/hotcue ,isidh
inline constexpr Adresse e_hotcue{"/e/hotcue", ",isidh", Richtung::vom_kern, false, 5};
static_assert(e_hotcue.typen.size() - 1 == e_hotcue.felder);
// §5.9 /e/rueckweg ,sih
inline constexpr Adresse e_rueckweg{"/e/rueckweg", ",sih", Richtung::vom_kern, false, 3};
static_assert(e_rueckweg.typen.size() - 1 == e_rueckweg.felder);
// §5.9 /e/ki ,ish
inline constexpr Adresse e_ki{"/e/ki", ",ish", Richtung::vom_kern, false, 3};
static_assert(e_ki.typen.size() - 1 == e_ki.felder);
// §5.9 /e/tempo ,dddh
inline constexpr Adresse e_tempo{"/e/tempo", ",dddh", Richtung::vom_kern, false, 4};
static_assert(e_tempo.typen.size() - 1 == e_tempo.felder);
// §5.9 /e/neustart ,ih
inline constexpr Adresse e_neustart{"/e/neustart", ",ih", Richtung::vom_kern, false, 2};
static_assert(e_neustart.typen.size() - 1 == e_neustart.felder);
// §5.9 /e/protokollfehler ,ss
inline constexpr Adresse e_protokollfehler{"/e/protokollfehler", ",ss", Richtung::vom_kern, false, 2};
static_assert(e_protokollfehler.typen.size() - 1 == e_protokollfehler.felder);
// §5.10 /nb ,iiih
inline constexpr Adresse nb{"/nb", ",iiih", Richtung::von_notbahn, false, 4};
static_assert(nb.typen.size() - 1 == nb.felder);
// §5.12 /e/fx ,iidddddi
inline constexpr Adresse e_fx{"/e/fx", ",iidddddi", Richtung::vom_kern, false, 8};
static_assert(e_fx.typen.size() - 1 == e_fx.felder);
// §5.12 /e/fx/zuweisung ,isi
inline constexpr Adresse e_fx_zuweisung{"/e/fx/zuweisung", ",isi", Richtung::vom_kern, false, 3};
static_assert(e_fx_zuweisung.typen.size() - 1 == e_fx_zuweisung.felder);
// §5.12 /e/kanal_limiter ,ii
inline constexpr Adresse e_kanal_limiter{"/e/kanal_limiter", ",ii", Richtung::vom_kern, false, 2};
static_assert(e_kanal_limiter.typen.size() - 1 == e_kanal_limiter.felder);
// §5.12 /e/replay ,ii
inline constexpr Adresse e_replay{"/e/replay", ",ii", Richtung::vom_kern, false, 2};
static_assert(e_replay.typen.size() - 1 == e_replay.felder);
// §5.12 /e/fx/routing ,i
inline constexpr Adresse e_fx_routing{"/e/fx/routing", ",i", Richtung::vom_kern, false, 1};
static_assert(e_fx_routing.typen.size() - 1 == e_fx_routing.felder);
// §5.12 /e/container/quelle ,ii
inline constexpr Adresse e_container_quelle{"/e/container/quelle", ",ii", Richtung::vom_kern, false, 2};
static_assert(e_container_quelle.typen.size() - 1 == e_container_quelle.felder);
// §5.15 /e/ext ,iiii
inline constexpr Adresse e_ext{"/e/ext", ",iiii", Richtung::vom_kern, false, 4};
static_assert(e_ext.typen.size() - 1 == e_ext.felder);
// §5.15 /e/ext/probe ,hiii
inline constexpr Adresse e_ext_probe{"/e/ext/probe", ",hiii", Richtung::vom_kern, false, 4};
static_assert(e_ext_probe.typen.size() - 1 == e_ext_probe.felder);
// §5.12 /e/graph ,ss
inline constexpr Adresse e_graph{"/e/graph", ",ss", Richtung::vom_kern, false, 2};
static_assert(e_graph.typen.size() - 1 == e_graph.felder);
// §5.13 /zustand/arr ,iiidhdif
inline constexpr Adresse zustand_arr{"/zustand/arr", ",iiidhdif", Richtung::vom_kern, false, 8};
static_assert(zustand_arr.typen.size() - 1 == zustand_arr.felder);
// §5.13 /zustand/arr/midi ,iiiii
inline constexpr Adresse zustand_arr_midi{"/zustand/arr/midi", ",iiiii", Richtung::vom_kern, false, 5};
static_assert(zustand_arr_midi.typen.size() - 1 == zustand_arr_midi.felder);
// §5.13 /zustand/arr/tempo_karte ,i
inline constexpr Adresse zustand_arr_tempo_karte{"/zustand/arr/tempo_karte", ",i", Richtung::vom_kern, false, 1};
static_assert(zustand_arr_tempo_karte.typen.size() - 1 == zustand_arr_tempo_karte.felder);
// §5.13 /zustand/warp ,iiiii
inline constexpr Adresse zustand_warp{"/zustand/warp", ",iiiii", Richtung::vom_kern, false, 5};
static_assert(zustand_warp.typen.size() - 1 == zustand_warp.felder);
// §5.13 /zustand/mod ,if
inline constexpr Adresse zustand_mod{"/zustand/mod", ",if", Richtung::vom_kern, false, 2};
static_assert(zustand_mod.typen.size() - 1 == zustand_mod.felder);
// §5.13 /zustand/zelle ,siiddid
inline constexpr Adresse zustand_zelle{"/zustand/zelle", ",siiddid", Richtung::vom_kern, false, 7};
static_assert(zustand_zelle.typen.size() - 1 == zustand_zelle.felder);
// §5.13 /zustand/ins_host ,iiiiiiiiiiiiiiiiiiiiiiiii
inline constexpr Adresse zustand_ins_host{"/zustand/ins_host", ",iiiiiiiiiiiiiiiiiiiiiiiii", Richtung::vom_kern, false, 25};
static_assert(zustand_ins_host.typen.size() - 1 == zustand_ins_host.felder);
// §5.13 /zustand/hall_pool ,iiii
inline constexpr Adresse zustand_hall_pool{"/zustand/hall_pool", ",iiii", Richtung::vom_kern, false, 4};
static_assert(zustand_hall_pool.typen.size() - 1 == zustand_hall_pool.felder);
// §5.13 /zustand/spur_pool ,iiiiiiiiiiiiii
inline constexpr Adresse zustand_spur_pool{"/zustand/spur_pool", ",iiiiiiiiiiiiii", Richtung::vom_kern, false, 14};
static_assert(zustand_spur_pool.typen.size() - 1 == zustand_spur_pool.felder);
// §5.14 /zustand/ein ,ihhhh
inline constexpr Adresse zustand_ein{"/zustand/ein", ",ihhhh", Richtung::vom_kern, false, 5};
static_assert(zustand_ein.typen.size() - 1 == zustand_ein.felder);
// §5.14 /zustand/rec ,iiihdiii
inline constexpr Adresse zustand_rec{"/zustand/rec", ",iiihdiii", Richtung::vom_kern, false, 8};
static_assert(zustand_rec.typen.size() - 1 == zustand_rec.felder);
// §5.14 /e/aufnahme ,iiihhii
inline constexpr Adresse e_aufnahme{"/e/aufnahme", ",iiihhii", Richtung::vom_kern, false, 7};
static_assert(e_aufnahme.typen.size() - 1 == e_aufnahme.felder);
// §5.13 /e/freeze ,iiih
inline constexpr Adresse e_freeze{"/e/freeze", ",iiih", Richtung::vom_kern, false, 4};
static_assert(e_freeze.typen.size() - 1 == e_freeze.felder);
// §5.13 /e/abgriff ,iiiih
inline constexpr Adresse e_abgriff{"/e/abgriff", ",iiiih", Richtung::vom_kern, false, 5};
static_assert(e_abgriff.typen.size() - 1 == e_abgriff.felder);
// §5.13 /e/export_lauf ,hfiis
inline constexpr Adresse e_export_lauf{"/e/export_lauf", ",hfiis", Richtung::vom_kern, false, 5};
static_assert(e_export_lauf.typen.size() - 1 == e_export_lauf.felder);
// §5.13 /e/ins_host ,ii
inline constexpr Adresse e_ins_host{"/e/ins_host", ",ii", Richtung::vom_kern, false, 2};
static_assert(e_ins_host.typen.size() - 1 == e_ins_host.felder);
// §5.13 /e/ins_mess ,iis
inline constexpr Adresse e_ins_mess{"/e/ins_mess", ",iis", Richtung::vom_kern, false, 3};
static_assert(e_ins_mess.typen.size() - 1 == e_ins_mess.felder);
// §5.13 /e/auto ,isi
inline constexpr Adresse e_auto{"/e/auto", ",isi", Richtung::vom_kern, false, 3};
static_assert(e_auto.typen.size() - 1 == e_auto.felder);
// §5.13 /e/auto_punkt ,sdf
inline constexpr Adresse e_auto_punkt{"/e/auto_punkt", ",sdf", Richtung::vom_kern, false, 3};
static_assert(e_auto_punkt.typen.size() - 1 == e_auto_punkt.felder);
// §5.11 /e/mitschnitt ,siid
inline constexpr Adresse e_mitschnitt{"/e/mitschnitt", ",siid", Richtung::vom_kern, false, 4};
static_assert(e_mitschnitt.typen.size() - 1 == e_mitschnitt.felder);
// §19.0 /test/hand ,sfh
inline constexpr Adresse test_hand{"/test/hand", ",sfh", Richtung::an_kern, true, 3};
static_assert(test_hand.typen.size() - 1 == test_hand.felder);
// §19.0 /test/klick ,hssi
inline constexpr Adresse test_klick{"/test/klick", ",hssi", Richtung::an_kern, true, 4};
static_assert(test_klick.typen.size() - 1 == test_klick.felder);

inline constexpr std::array<Adresse, 155> alle{
    k_hallo,
    k_tschuess,
    k_willkommen,
    k_set_neu,
    k_taktart,
    k_tempo_rampe,
    k_storno,
    k_teil,
    k_abbruch,
    k_deck_laden,
    k_deck_entladen,
    k_deck_start,
    k_deck_stopp,
    k_deck_loop,
    k_deck_loop_laenge,
    k_deck_roll,
    k_deck_sprung,
    k_deck_hotcue,
    k_deck_hotcue_setzen,
    k_deck_scrub,
    k_deck_raster,
    k_deck_slip,
    k_deck_basis_tausch,
    k_hoerschein,
    k_hoerschein_weg,
    k_schuss,
    k_hand_frei,
    k_hand_stellung,
    k_hand_shown,
    k_ki_stopp,
    k_ki_frei,
    k_ki_spur,
    k_ki_stufe,
    k_vorschlag_kanal,
    k_led,
    k_kiste,
    k_mapping,
    k_lernen,
    k_live_tasten,
    k_live_klick,
    k_live_pads,
    k_latenz,
    erz_strom,
    erz_fenster,
    erz_ev,
    erz_cc,
    erz_pad,
    k_loop_rec,
    k_loop_rec_ende,
    k_fx,
    k_fx_zuweisung,
    k_fx_routing,
    k_container_quelle,
    k_container_input,
    k_ext_clock,
    k_ext_run,
    k_ext_lead,
    k_ext_probe,
    k_kanal_graph,
    k_graph_frage,
    k_arr_laden,
    k_arr_laden_ab,
    k_arr_start,
    k_arr_stopp,
    k_arr_loop,
    k_arr_metronom,
    k_arr_tempo_karte,
    k_arr_freeze,
    k_arr_abgriff,
    k_arr_export_lauf,
    k_arr_ins_host,
    k_arr_ins_mess,
    k_scope_tap,
    k_arr_auto,
    k_arr_arm,
    k_arr_note,
    k_arr_roll,
    k_arr_stift,
    k_arr_zelle_start,
    k_arr_zelle_stopp,
    k_arr_zelle_verwerfen,
    k_arr_geraet_wert,
    k_arr_geraet_wert_start,
    k_rec_spur,
    k_rec_start,
    k_rec_stopp,
    erz_quittung,
    q,
    q_stand,
    uhr,
    takt,
    zustand_kern,
    zustand_deck,
    zustand_komp,
    zustand_mix,
    e_ins_gr,
    e_stufe_pegel,
    e_graph_late,
    zustand_chain,
    e_chain_overload,
    zustand_spektrum,
    pegel,
    e_regler,
    e_hand,
    e_taste,
    e_note,
    e_pad,
    e_seitenziel,
    e_gelernt,
    e_geladen,
    e_halter,
    e_invariante,
    e_rueckfall,
    e_frist,
    e_luecke,
    e_quantum,
    e_raster,
    e_hotcue,
    e_rueckweg,
    e_ki,
    e_tempo,
    e_neustart,
    e_protokollfehler,
    nb,
    e_fx,
    e_fx_zuweisung,
    e_kanal_limiter,
    e_replay,
    e_fx_routing,
    e_container_quelle,
    e_ext,
    e_ext_probe,
    e_graph,
    zustand_arr,
    zustand_arr_midi,
    zustand_arr_tempo_karte,
    zustand_warp,
    zustand_mod,
    zustand_zelle,
    zustand_ins_host,
    zustand_hall_pool,
    zustand_spur_pool,
    zustand_ein,
    zustand_rec,
    e_aufnahme,
    e_freeze,
    e_abgriff,
    e_export_lauf,
    e_ins_host,
    e_ins_mess,
    e_auto,
    e_auto_punkt,
    e_mitschnitt,
    test_hand,
    test_klick,
};

constexpr const Adresse* finde(std::string_view pfad) {
  for (const auto& a : alle) {
    if (a.pfad == pfad) return &a;
  }
  return nullptr;
}

// Feldnummern je Adresse: feld::<adresse>::<feld>
namespace feld {
namespace k_hallo { enum : std::size_t { name = 0, port = 1, protokoll = 2 }; }
namespace k_tschuess { enum : std::size_t { name = 0 }; }
namespace k_willkommen { enum : std::size_t { protokoll = 0, generation = 1, sample = 2, beat = 3, bpm = 4, kern_version = 5 }; }
namespace k_set_neu { enum : std::size_t { id = 0, quelle = 1, start_bpm = 2 }; }
namespace k_taktart { enum : std::size_t { id = 0, quelle = 1, beats = 2 }; }
namespace k_tempo_rampe { enum : std::size_t { id = 0, quelle = 1, ab_beat = 2, ziel_bpm = 3, dauer_beats = 4 }; }
namespace k_storno { enum : std::size_t { id = 0, quelle = 1, ziel_id = 2 }; }
namespace k_teil { enum : std::size_t { id = 0, quelle = 1, plan = 2, teil = 3, pfad = 4, ab_beat = 5, dauer_beats = 6, nach = 7, form = 8, politik = 9, gruppe = 10, hoerschein = 11 }; }
namespace k_abbruch { enum : std::size_t { id = 0, quelle = 1, plan = 2, teile = 3 }; }
namespace k_deck_laden { enum : std::size_t { id = 0, quelle = 1, deck = 2, material_id = 3, basis_bpm = 4, fassung = 5, mit_stems = 6 }; }
namespace k_deck_entladen { enum : std::size_t { id = 0, quelle = 1, deck = 2 }; }
namespace k_deck_start { enum : std::size_t { id = 0, quelle = 1, plan = 2, gruppe = 3, hoerschein = 4, deck = 5, ab_beat = 6, quell_beat = 7, politik = 8 }; }
namespace k_deck_stopp { enum : std::size_t { id = 0, quelle = 1, plan = 2, gruppe = 3, hoerschein = 4, deck = 5, ab_beat = 6, politik = 7 }; }
namespace k_deck_loop { enum : std::size_t { id = 0, quelle = 1, plan = 2, gruppe = 3, hoerschein = 4, deck = 5, ab_beat = 6, laenge_beats = 7, politik = 8, raster_beats = 9 }; }
namespace k_deck_loop_laenge { enum : std::size_t { id = 0, quelle = 1, plan = 2, gruppe = 3, hoerschein = 4, deck = 5, ab_beat = 6, start_beat = 7, laenge_beats = 8, politik = 9, raster_beats = 10 }; }
namespace k_deck_roll { enum : std::size_t { id = 0, quelle = 1, plan = 2, gruppe = 3, hoerschein = 4, deck = 5, ab_beat = 6, laenge_beats = 7, art = 8, politik = 9, raster_beats = 10 }; }
namespace k_deck_sprung { enum : std::size_t { id = 0, quelle = 1, plan = 2, gruppe = 3, hoerschein = 4, deck = 5, ab_beat = 6, delta_beats = 7, politik = 8, raster_beats = 9 }; }
namespace k_deck_hotcue { enum : std::size_t { id = 0, quelle = 1, plan = 2, gruppe = 3, hoerschein = 4, deck = 5, ab_beat = 6, nr = 7, politik = 8, raster_beats = 9 }; }
namespace k_deck_hotcue_setzen { enum : std::size_t { id = 0, quelle = 1, deck = 2, nr = 3, quell_beat = 4 }; }
namespace k_deck_scrub { enum : std::size_t { id = 0, quelle = 1, deck = 2, phase = 3, delta_beats = 4 }; }
namespace k_deck_raster { enum : std::size_t { id = 0, quelle = 1, deck = 2, material_id = 3, basis_bpm = 4, fassung = 5, versatz_frames = 6 }; }
namespace k_deck_slip { enum : std::size_t { id = 0, quelle = 1, deck = 2, an = 3 }; }
namespace k_deck_basis_tausch { enum : std::size_t { id = 0, quelle = 1, deck = 2, basis_bpm = 3, fassung = 4, ab_beat = 5 }; }
namespace k_hoerschein { enum : std::size_t { id = 0, quelle = 1, hs_id = 2, kanal = 3, inhalt = 4, urteil = 5, bpm_messung = 6, gueltig_bis_beat = 7, quell_von = 8, quell_bis = 9, sync_ms = 10, pegel_diff_db = 11, lufs_kurz = 12 }; }
namespace k_hoerschein_weg { enum : std::size_t { id = 0, quelle = 1, hs_id = 2 }; }
namespace k_schuss { enum : std::size_t { id = 0, quelle = 1, ab_beat = 2, material_id = 3, fassung = 4, schuss_nr = 5, pad = 6, pegel_db = 7, politik = 8 }; }
namespace k_hand_frei { enum : std::size_t { id = 0, quelle = 1, pfade = 2 }; }
namespace k_hand_stellung { enum : std::size_t { id = 0, quelle = 1, pfad = 2, wert = 3 }; }
namespace k_hand_shown { enum : std::size_t { id = 0, quelle = 1, pfad = 2, wert = 3 }; }
namespace k_ki_stopp { enum : std::size_t { id = 0, quelle = 1 }; }
namespace k_ki_frei { enum : std::size_t { id = 0, quelle = 1 }; }
namespace k_ki_spur { enum : std::size_t { id = 0, quelle = 1, kanaele = 2 }; }
namespace k_ki_stufe { enum : std::size_t { id = 0, quelle = 1, stufe = 2 }; }
namespace k_vorschlag_kanal { enum : std::size_t { id = 0, quelle = 1, kanal = 2 }; }
namespace k_led { enum : std::size_t { id = 0, quelle = 1, name = 2, zustand = 3 }; }
namespace k_kiste { enum : std::size_t { id = 0, quelle = 1 }; }
namespace k_mapping { enum : std::size_t { id = 0, quelle = 1, geraet = 2 }; }
namespace k_lernen { enum : std::size_t { id = 0, quelle = 1, an = 2 }; }
namespace k_live_tasten { enum : std::size_t { id = 0, quelle = 1, strom = 2 }; }
namespace k_live_klick { enum : std::size_t { id = 0, quelle = 1, an = 2, ab_beat = 3, takte = 4 }; }
namespace k_live_pads { enum : std::size_t { id = 0, quelle = 1, port = 2, kanal = 3 }; }
namespace k_latenz { enum : std::size_t { id = 0, quelle = 1, ziel = 2, samples = 3 }; }
namespace erz_strom { enum : std::size_t { id = 0, quelle = 1, strom = 2, ziel = 3 }; }
namespace erz_fenster { enum : std::size_t { strom = 0, sendung = 1, modus = 2, kappe = 3, ab_beat = 4, bis_beat = 5, t_send_us = 6 }; }
namespace erz_ev { enum : std::size_t { strom = 0, muster = 1, ev_id = 2, note = 3, beat = 4, dauer_beats = 5, velocity = 6 }; }
namespace erz_cc { enum : std::size_t { strom = 0, ev_id = 1, cc = 2, beat = 3, wert = 4 }; }
namespace erz_pad { enum : std::size_t { strom = 0, note = 1, velocity = 2 }; }
namespace k_loop_rec { enum : std::size_t { id = 0, quelle = 1, beats = 2, name = 3, abgriff = 4 }; }
namespace k_loop_rec_ende { enum : std::size_t { id = 0, quelle = 1, name = 2 }; }
namespace k_fx { enum : std::size_t { id = 0, quelle = 1, einheit = 2, art = 3, beats = 4, wet = 5, param1 = 6, param2 = 7, param3 = 8, an = 9 }; }
namespace k_fx_zuweisung { enum : std::size_t { id = 0, quelle = 1, einheit = 2, kanal = 3, an = 4 }; }
namespace k_fx_routing { enum : std::size_t { id = 0, quelle = 1, routing = 2 }; }
namespace k_container_quelle { enum : std::size_t { id = 0, quelle = 1, container = 2, art = 3 }; }
namespace k_container_input { enum : std::size_t { id = 0, quelle = 1, container = 2, paar = 3, versatz = 4, verzoegerung = 5 }; }
namespace k_ext_clock { enum : std::size_t { id = 0, quelle = 1, port = 2, an = 3 }; }
namespace k_ext_run { enum : std::size_t { id = 0, quelle = 1, port = 2, an = 3 }; }
namespace k_ext_lead { enum : std::size_t { id = 0, quelle = 1, port = 2, samples = 3 }; }
namespace k_ext_probe { enum : std::size_t { id = 0, quelle = 1, port = 2, paar = 3, art = 4, kanal = 5, ton = 6 }; }
namespace k_kanal_graph { enum : std::size_t { id = 0, quelle = 1, kanal = 2, name = 3 }; }
namespace k_graph_frage { enum : std::size_t { id = 0, quelle = 1 }; }
namespace k_arr_laden { enum : std::size_t { id = 0, quelle = 1, nr = 2 }; }
namespace k_arr_laden_ab { enum : std::size_t { id = 0, quelle = 1, nr = 2, ab_beat = 3 }; }
namespace k_arr_start { enum : std::size_t { id = 0, quelle = 1, start_beat = 2, quant = 3 }; }
namespace k_arr_stopp { enum : std::size_t { id = 0, quelle = 1, quant = 2 }; }
namespace k_arr_loop { enum : std::size_t { id = 0, quelle = 1, an = 2, von_beat = 3, bis_beat = 4 }; }
namespace k_arr_metronom { enum : std::size_t { id = 0, quelle = 1, an = 2, pegel_db = 3, ziel = 4 }; }
namespace k_arr_tempo_karte { enum : std::size_t { id = 0, quelle = 1, an = 2 }; }
namespace k_arr_freeze { enum : std::size_t { id = 0, quelle = 1, spur = 2, von_beat = 3, bis_beat = 4, kennung = 5 }; }
namespace k_arr_abgriff { enum : std::size_t { id = 0, quelle = 1, art = 2, nr = 3, punkt = 4, von_beat = 5, bis_beat = 6, kennung = 7 }; }
namespace k_arr_export_lauf { enum : std::size_t { id = 0, quelle = 1, pfad = 2, von_beat = 3, bis_beat = 4 }; }
namespace k_arr_ins_host { enum : std::size_t { id = 0, quelle = 1, h = 2, gesund = 3 }; }
namespace k_arr_ins_mess { enum : std::size_t { id = 0, quelle = 1, h = 2 }; }
namespace k_scope_tap { enum : std::size_t { id = 0, quelle = 1, slot = 2, kind = 3, nr = 4, point = 5, art = 6 }; }
namespace k_arr_auto { enum : std::size_t { id = 0, quelle = 1, spur = 2, ziel = 3, an = 4 }; }
namespace k_arr_arm { enum : std::size_t { id = 0, quelle = 1, spur = 2, an = 3, modus = 4 }; }
namespace k_arr_note { enum : std::size_t { id = 0, quelle = 1, spur = 2, ton = 3, vel = 4 }; }
namespace k_arr_roll { enum : std::size_t { id = 0, quelle = 1, spur = 2, ton = 3, vel = 4, laenge_beats = 5, ab_beat = 6, swing = 7 }; }
namespace k_arr_stift { enum : std::size_t { id = 0, quelle = 1, spur = 2, satz = 3, zeile = 4, spalte = 5, wert = 6 }; }
namespace k_arr_zelle_start { enum : std::size_t { id = 0, quelle = 1, spur = 2, zelle = 3, ab_beat = 4, versatz_beats = 5 }; }
namespace k_arr_zelle_stopp { enum : std::size_t { id = 0, quelle = 1, spur = 2, ab_beat = 3 }; }
namespace k_arr_zelle_verwerfen { enum : std::size_t { id = 0, quelle = 1, spur = 2, ab_beat = 3 }; }
namespace k_arr_geraet_wert { enum : std::size_t { id = 0, quelle = 1, spur = 2, param = 3, wert = 4 }; }
namespace k_arr_geraet_wert_start { enum : std::size_t { id = 0, quelle = 1, spur = 2, param = 3, wert = 4, ab_beat = 5 }; }
namespace k_rec_spur { enum : std::size_t { id = 0, quelle = 1, spur = 2, scharf = 3, eingang = 4, modus = 5, monitor = 6 }; }
namespace k_rec_start { enum : std::size_t { id = 0, quelle = 1, kennung = 2, nachlauf_samples = 3, frist_samples = 4, vorzaehler_takte = 5 }; }
namespace k_rec_stopp { enum : std::size_t { id = 0, quelle = 1 }; }
namespace erz_quittung { enum : std::size_t { strom = 0, sendung = 1, verworfen = 2, verworfen_anderes_muster = 3, eingefuegt = 4, zu_spaet = 5, ungehoert = 6, voll = 7 }; }
namespace q { enum : std::size_t { id = 0, quelle = 1, status = 2, ist_sample = 3, ist_beat = 4, grund = 5 }; }
namespace q_stand { enum : std::size_t { id = 0, quelle = 1, status = 2, ist_sample = 3, ist_beat = 4, grund = 5 }; }
namespace uhr { enum : std::size_t { sample = 0, mono_ns = 1, beat = 2, bpm = 3, bpm_pro_s = 4 }; }
namespace takt { enum : std::size_t { takt = 0, phrase = 1, sample = 2, beat = 3, bpm = 4 }; }
namespace zustand_kern { enum : std::size_t { generation = 0, quantum = 1, sample = 2, frame_luecken = 3, ausgelassene_perioden = 4, cb_max_us = 5, cb_p99_us = 6, aufwach_max_us = 7, stretcher_aktiv = 8, befehle_wartend = 9, ki_gestoppt = 10, ereignisse_verloren = 11 }; }
namespace zustand_deck { enum : std::size_t { deck = 0, status = 1, material_id = 2, basis_bpm = 3, fassung = 4, quell_beat = 5, beats_bis_ende = 6, faktor = 7, vorlauf_ms = 8, hoerweg = 9, stretcher_fuell = 10, versatz_intern_ms = 11, keylock_unterlauf = 12, keylock_aufgegeben = 13 }; }
namespace zustand_komp { enum : std::size_t { kanal = 0, gr_db = 1 }; }
namespace zustand_mix { enum : std::size_t { kanal = 0, gate_db = 1, mb_tief_db = 2, mb_mitte_db = 3, mb_hoch_db = 4, lim_db = 5 }; }
namespace e_ins_gr { enum : std::size_t { kanal = 0, gr_db = 1 }; }
namespace e_stufe_pegel { enum : std::size_t { kanal = 0, ein_db = 1, aus_db = 2 }; }
namespace e_graph_late { enum : std::size_t { strom = 0, blocks = 1 }; }
namespace zustand_chain { enum : std::size_t { strip = 0, order = 1, slot = 2, on = 3, mix = 4, asleep = 5, leaving = 6, cost = 7 }; }
namespace e_chain_overload { enum : std::size_t { strip = 0, slot = 1, cost = 2, load = 3 }; }
namespace zustand_spektrum { enum : std::size_t { kanal = 0, rahmen = 1, pegel = 2 }; }
namespace pegel { enum : std::size_t { kanal = 0, spitze_db = 1, echtspitze_dbtp = 2, lufs_m = 3, lufs_s = 4, band_tief_db = 5, band_mitte_db = 6, band_hoch_db = 7 }; }
namespace e_regler { enum : std::size_t { pfad = 0, wert = 1, halter = 2, sample = 3, beat = 4 }; }
namespace e_hand { enum : std::size_t { pfad = 0, wert = 1, sample = 2, beat = 3 }; }
namespace e_taste { enum : std::size_t { name = 0, wert = 1, sample = 2, beat = 3 }; }
namespace e_note { enum : std::size_t { quelle = 0, ton = 1, vel = 2, sample = 3, beat = 4 }; }
namespace e_pad { enum : std::size_t { quelle = 0, kanal = 1, ton = 2, vel = 3, spur = 4, ton_ziel = 5, sample = 6, beat = 7 }; }
namespace e_seitenziel { enum : std::size_t { ziel = 0, wert = 1, quelle = 2, sample = 3, beat = 4 }; }
namespace e_gelernt { enum : std::size_t { id = 0, quelle = 1, kanal = 2, nr = 3, wert = 4, belegt = 5 }; }
namespace e_geladen { enum : std::size_t { deck = 0, material_id = 1, basis_bpm = 2, fassung = 3, mit_stems = 4, sample = 5 }; }
namespace e_halter { enum : std::size_t { pfad = 0, halter = 1, sample = 2, beat = 3 }; }
namespace e_invariante { enum : std::size_t { art = 0, plan = 1, teil = 2, sample = 3, beat = 4 }; }
namespace e_rueckfall { enum : std::size_t { deck = 0, an = 1, quell_beat_start = 2, laenge_beats = 3, beat = 4, sample = 5 }; }
namespace e_frist { enum : std::size_t { deck = 0, beats_bis_ende = 1, beat = 2, sample = 3 }; }
namespace e_luecke { enum : std::size_t { sample = 0, frames = 1, zyklen = 2 }; }
namespace e_quantum { enum : std::size_t { alt = 0, neu = 1, sample = 2 }; }
namespace e_raster { enum : std::size_t { deck = 0, material_id = 1, quell_beat = 2, versatz_ms = 3, sample = 4 }; }
namespace e_hotcue { enum : std::size_t { deck = 0, material_id = 1, nr = 2, quell_beat = 3, sample = 4 }; }
namespace e_rueckweg { enum : std::size_t { kanal = 0, lebt = 1, sample = 2 }; }
namespace e_ki { enum : std::size_t { gestoppt = 0, grund = 1, sample = 2 }; }
namespace e_tempo { enum : std::size_t { bpm = 0, ab_beat = 1, dauer_beats = 2, sample = 3 }; }
namespace e_neustart { enum : std::size_t { generation = 0, sample = 1 }; }
namespace e_protokollfehler { enum : std::size_t { adresse = 0, grund = 1 }; }
namespace nb { enum : std::size_t { zustand = 0, takte_in_schleife = 1, generation_gesehen = 2, w = 3 }; }
namespace e_fx { enum : std::size_t { einheit = 0, art = 1, beats = 2, wet = 3, param1 = 4, param2 = 5, param3 = 6, an = 7 }; }
namespace e_fx_zuweisung { enum : std::size_t { einheit = 0, kanal = 1, an = 2 }; }
namespace e_kanal_limiter { enum : std::size_t { gebaut = 0, latenz_samples = 1 }; }
namespace e_replay { enum : std::size_t { running = 0, rows = 1 }; }
namespace e_fx_routing { enum : std::size_t { routing = 0 }; }
namespace e_container_quelle { enum : std::size_t { container = 0, art = 1 }; }
namespace e_ext { enum : std::size_t { port = 0, uhr = 1, lauf = 2, lead = 3 }; }
namespace e_ext_probe { enum : std::size_t { id = 0, port = 1, samples = 2, quantum = 3 }; }
namespace e_graph { enum : std::size_t { kanal = 0, name = 1 }; }
namespace zustand_arr { enum : std::size_t { nr = 0, status = 1, loop_an = 2, projekt_beat = 3, ursprung_sample = 4, start_beat = 5, metronom_an = 6, limiter_db = 7 }; }
namespace zustand_arr_midi { enum : std::size_t { spur = 0, gehalten = 1, ein = 2, aus = 3, verloren = 4 }; }
namespace zustand_arr_tempo_karte { enum : std::size_t { zustand = 0 }; }
namespace zustand_warp { enum : std::size_t { stimmen = 0, unterlauf = 1, kein_platz = 2, spaet = 3, faeden = 4 }; }
namespace zustand_mod { enum : std::size_t { nr = 0, wert = 1 }; }
namespace zustand_zelle { enum : std::size_t { spur = 0, zelle = 1, verwaist = 2, ab_beat = 3, versatz_beats = 4, wartend = 5, wartend_ab = 6 }; }
namespace zustand_ins_host { enum : std::size_t { h_1 = 0, gesund_1 = 1, rundweg_1 = 2, h_2 = 3, gesund_2 = 4, rundweg_2 = 5, h_3 = 6, gesund_3 = 7, rundweg_3 = 8, h_4 = 9, gesund_4 = 10, rundweg_4 = 11, h_5 = 12, gesund_5 = 13, rundweg_5 = 14, h_6 = 15, gesund_6 = 16, rundweg_6 = 17, h_7 = 18, gesund_7 = 19, rundweg_7 = 20, h_8 = 21, gesund_8 = 22, rundweg_8 = 23, schluessel_da = 24 }; }
namespace zustand_hall_pool { enum : std::size_t { an = 0, faeden = 1, spaet = 2, zurueck = 3 }; }
namespace zustand_spur_pool { enum : std::size_t { an = 0, modus = 1, blocks_parallel = 2, einheiten_worker = 3, einheiten_caller = 4, seriell_summe = 5, haengt = 6, spaet = 7, zurueck = 8, abgekoppelt = 9, ausgesetzt = 10, tausch_verschoben = 11, bk_schlafend = 12, bk_geschlafen_bloecke = 13 }; }
namespace zustand_ein { enum : std::size_t { verbunden = 0, midi_gesehen = 1, midi_verloren = 2, midi_sample = 3, flanke_sample = 4 }; }
namespace zustand_rec { enum : std::size_t { status = 0, kennung = 1, scharf = 2, luecken = 3, projekt_beat = 4, ausgang_vorhalt = 5, quantum = 6, rec_midi_scharf = 7 }; }
namespace e_aufnahme { enum : std::size_t { spur = 0, kennung = 1, status = 2, frames = 3, start_sample = 4, luecken = 5, art = 6 }; }
namespace e_freeze { enum : std::size_t { spur = 0, kennung = 1, status = 2, frames = 3 }; }
namespace e_abgriff { enum : std::size_t { art = 0, nr = 1, kennung = 2, status = 3, frames = 4 }; }
namespace e_export_lauf { enum : std::size_t { frames = 0, spitze = 1, luecken = 2, ungesund = 3, grund = 4 }; }
namespace e_ins_host { enum : std::size_t { h = 0, gesund = 1 }; }
namespace e_ins_mess { enum : std::size_t { h = 0, rundweg = 1, grund = 2 }; }
namespace e_auto { enum : std::size_t { spur = 0, ziel = 1, zustand = 2 }; }
namespace e_auto_punkt { enum : std::size_t { pfad = 0, projekt_beat = 1, wert = 2 }; }
namespace e_mitschnitt { enum : std::size_t { name = 0, beats = 1, status = 2, ab_beat = 3 }; }
namespace test_hand { enum : std::size_t { pfad = 0, midi_roh = 1, sample = 2 }; }
namespace test_klick { enum : std::size_t { id = 0, quelle = 1, kanal = 2, an = 3 }; }
}  // namespace feld

// Optionaler Schwanz nach den festen Feldern (Scheibe 3): 0 bis n Wiederholungen dieser Typen, z. B. (nr, wert)
namespace schwanz {
inline constexpr std::string_view k_live_pads = "iii";
inline constexpr std::string_view erz_ev = "if";
}  // namespace schwanz

// Bereiche aus dem Vertragstext: bereich::<adresse>::<feld>_min, _max
namespace bereich {
namespace k_hallo { inline constexpr double protokoll_min = 1; inline constexpr double protokoll_max = 1; }
namespace k_taktart { inline constexpr double beats_min = 2; inline constexpr double beats_max = 12; }
namespace k_tempo_rampe { inline constexpr double ziel_bpm_min = 60; inline constexpr double ziel_bpm_max = 200; inline constexpr double dauer_beats_min = 1.0; }
namespace k_teil { inline constexpr double teil_min = 0; inline constexpr double dauer_beats_min = 0; }
namespace k_deck_laden { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; inline constexpr double fassung_min = 1; }
namespace k_deck_entladen { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; }
namespace k_deck_start { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; }
namespace k_deck_stopp { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; }
namespace k_deck_loop { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; inline constexpr double laenge_beats_min = 0; inline constexpr double laenge_beats_max = 128; }
namespace k_deck_loop_laenge { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; inline constexpr double laenge_beats_min = 0.03125; inline constexpr double laenge_beats_max = 128; }
namespace k_deck_roll { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; inline constexpr double laenge_beats_min = 0; }
namespace k_deck_sprung { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; }
namespace k_deck_hotcue { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; inline constexpr double nr_min = 1; inline constexpr double nr_max = 8; }
namespace k_deck_hotcue_setzen { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; inline constexpr double nr_min = 1; inline constexpr double nr_max = 8; }
namespace k_deck_scrub { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; inline constexpr double phase_min = 0; inline constexpr double phase_max = 2; }
namespace k_deck_raster { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; inline constexpr double versatz_frames_min = -192000; inline constexpr double versatz_frames_max = 192000; }
namespace k_deck_slip { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; }
namespace k_deck_basis_tausch { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; inline constexpr double fassung_min = 1; }
namespace k_schuss { inline constexpr double fassung_min = 1; inline constexpr double pad_min = 1; inline constexpr double pad_max = 2; }
namespace k_hand_stellung { inline constexpr double wert_min = 0; inline constexpr double wert_max = 1; }
namespace k_hand_shown { inline constexpr double wert_min = 0; inline constexpr double wert_max = 1; }
namespace k_ki_stufe { inline constexpr double stufe_min = 0; inline constexpr double stufe_max = 3; }
namespace k_lernen { inline constexpr double an_min = 0; inline constexpr double an_max = 2; }
namespace k_live_tasten { inline constexpr double strom_min = 0; inline constexpr double strom_max = 10; }
namespace k_live_klick { inline constexpr double an_min = 0; inline constexpr double an_max = 1; inline constexpr double ab_beat_min = 0; inline constexpr double takte_min = 0; inline constexpr double takte_max = 16; }
namespace k_live_pads { inline constexpr double port_min = 1; inline constexpr double port_max = 8; inline constexpr double kanal_min = 1; inline constexpr double kanal_max = 16; }
namespace erz_strom { inline constexpr double strom_min = 1; inline constexpr double strom_max = 16; }
namespace erz_fenster { inline constexpr double strom_min = 1; inline constexpr double strom_max = 16; }
namespace erz_ev { inline constexpr double strom_min = 1; inline constexpr double strom_max = 16; inline constexpr double note_min = 0; inline constexpr double note_max = 255; inline constexpr double velocity_min = 0; inline constexpr double velocity_max = 1; }
namespace erz_cc { inline constexpr double strom_min = 1; inline constexpr double strom_max = 16; inline constexpr double wert_min = 0; inline constexpr double wert_max = 1; }
namespace erz_pad { inline constexpr double strom_min = 1; inline constexpr double strom_max = 16; inline constexpr double note_min = 0; inline constexpr double note_max = 255; inline constexpr double velocity_min = 0; inline constexpr double velocity_max = 1; }
namespace k_fx { inline constexpr double einheit_min = 1; inline constexpr double einheit_max = 2; inline constexpr double art_min = 1; inline constexpr double art_max = 12; inline constexpr double wet_min = 0; inline constexpr double wet_max = 1; inline constexpr double param1_min = 0; inline constexpr double param1_max = 1; inline constexpr double param2_min = 0; inline constexpr double param2_max = 1; inline constexpr double param3_min = 0; inline constexpr double param3_max = 1; inline constexpr double an_min = 0; inline constexpr double an_max = 1; }
namespace k_fx_zuweisung { inline constexpr double einheit_min = 1; inline constexpr double einheit_max = 3; inline constexpr double an_min = 0; inline constexpr double an_max = 1; }
namespace k_fx_routing { inline constexpr double routing_min = 0; inline constexpr double routing_max = 1; }
namespace k_container_quelle { inline constexpr double container_min = 1; inline constexpr double container_max = 9; inline constexpr double art_min = 0; inline constexpr double art_max = 3; }
namespace k_container_input { inline constexpr double container_min = 1; inline constexpr double container_max = 9; inline constexpr double paar_min = 0; inline constexpr double paar_max = 4; inline constexpr double versatz_min = 0; inline constexpr double versatz_max = 48000; inline constexpr double verzoegerung_min = 0; inline constexpr double verzoegerung_max = 4800; }
namespace k_ext_clock { inline constexpr double port_min = 1; inline constexpr double port_max = 6; inline constexpr double an_min = 0; inline constexpr double an_max = 1; }
namespace k_ext_run { inline constexpr double port_min = 1; inline constexpr double port_max = 6; inline constexpr double an_min = 0; inline constexpr double an_max = 1; }
namespace k_ext_lead { inline constexpr double port_min = 1; inline constexpr double port_max = 6; inline constexpr double samples_min = 0; inline constexpr double samples_max = 24000; }
namespace k_ext_probe { inline constexpr double port_min = 1; inline constexpr double port_max = 6; inline constexpr double paar_min = 1; inline constexpr double paar_max = 4; inline constexpr double art_min = 0; inline constexpr double art_max = 1; inline constexpr double kanal_min = 1; inline constexpr double kanal_max = 16; inline constexpr double ton_min = 0; inline constexpr double ton_max = 127; }
namespace k_arr_laden { inline constexpr double nr_min = 0; }
namespace k_arr_laden_ab { inline constexpr double nr_min = 0; inline constexpr double ab_beat_min = 0.0; }
namespace k_arr_start { inline constexpr double start_beat_min = 0.0; inline constexpr double quant_min = 0; inline constexpr double quant_max = 2; }
namespace k_arr_stopp { inline constexpr double quant_min = 0; inline constexpr double quant_max = 2; }
namespace k_arr_loop { inline constexpr double an_min = 0; inline constexpr double an_max = 1; inline constexpr double von_beat_min = 0.0; }
namespace k_arr_metronom { inline constexpr double an_min = 0; inline constexpr double an_max = 1; inline constexpr double pegel_db_min = -60; inline constexpr double pegel_db_max = 0; inline constexpr double ziel_min = 0; inline constexpr double ziel_max = 1; }
namespace k_arr_tempo_karte { inline constexpr double an_min = 0; inline constexpr double an_max = 1; }
namespace k_arr_freeze { inline constexpr double spur_min = 1; inline constexpr double spur_max = 128; inline constexpr double von_beat_min = 0.0; inline constexpr double kennung_min = 0; }
namespace k_arr_abgriff { inline constexpr double art_min = 0; inline constexpr double art_max = 3; inline constexpr double nr_min = 1; inline constexpr double nr_max = 128; inline constexpr double punkt_min = 0; inline constexpr double punkt_max = 1; inline constexpr double von_beat_min = 0.0; inline constexpr double kennung_min = 0; }
namespace k_arr_export_lauf { inline constexpr double von_beat_min = 0.0; }
namespace k_arr_ins_host { inline constexpr double h_min = 1; inline constexpr double h_max = 8; inline constexpr double gesund_min = 0; inline constexpr double gesund_max = 1; }
namespace k_arr_ins_mess { inline constexpr double h_min = 1; inline constexpr double h_max = 8; }
namespace k_scope_tap { inline constexpr double slot_min = 0; inline constexpr double slot_max = 1; inline constexpr double kind_min = 0; inline constexpr double kind_max = 7; inline constexpr double nr_min = 0; inline constexpr double point_min = 0; inline constexpr double point_max = 1; inline constexpr double art_min = 0; inline constexpr double art_max = 11; }
namespace k_arr_auto { inline constexpr double spur_min = 0; inline constexpr double spur_max = 128; inline constexpr double an_min = 0; inline constexpr double an_max = 1; }
namespace k_arr_arm { inline constexpr double spur_min = 0; inline constexpr double spur_max = 128; inline constexpr double an_min = 0; inline constexpr double an_max = 1; inline constexpr double modus_min = 0; inline constexpr double modus_max = 2; }
namespace k_arr_note { inline constexpr double spur_min = 1; inline constexpr double spur_max = 128; inline constexpr double ton_min = 0; inline constexpr double ton_max = 127; inline constexpr double vel_min = 0; inline constexpr double vel_max = 127; }
namespace k_arr_roll { inline constexpr double spur_min = 1; inline constexpr double spur_max = 128; inline constexpr double ton_min = 0; inline constexpr double ton_max = 127; inline constexpr double vel_min = 0; inline constexpr double vel_max = 127; inline constexpr double swing_min = 0.5; inline constexpr double swing_max = 0.8; }
namespace k_arr_stift { inline constexpr double spur_min = 1; inline constexpr double spur_max = 128; inline constexpr double satz_min = 0; inline constexpr double satz_max = 1; inline constexpr double zeile_min = 0; inline constexpr double zeile_max = 15; inline constexpr double spalte_min = 0; inline constexpr double spalte_max = 15; inline constexpr double wert_min = -1; inline constexpr double wert_max = 1; }
namespace k_arr_zelle_start { inline constexpr double zelle_min = 1; inline constexpr double zelle_max = 16; }
namespace k_arr_geraet_wert { inline constexpr double param_min = 0; inline constexpr double param_max = 63; inline constexpr double wert_min = 0; inline constexpr double wert_max = 1; }
namespace k_arr_geraet_wert_start { inline constexpr double param_min = 0; inline constexpr double param_max = 63; inline constexpr double wert_min = 0; inline constexpr double wert_max = 1; }
namespace k_rec_spur { inline constexpr double spur_min = 1; inline constexpr double spur_max = 128; inline constexpr double scharf_min = 0; inline constexpr double scharf_max = 1; inline constexpr double eingang_min = 0; inline constexpr double eingang_max = 30; inline constexpr double modus_min = 0; inline constexpr double modus_max = 3; inline constexpr double monitor_min = 0; inline constexpr double monitor_max = 2; }
namespace k_rec_start { inline constexpr double kennung_min = 0; inline constexpr double nachlauf_samples_min = 0; inline constexpr double nachlauf_samples_max = 480000; inline constexpr double frist_samples_min = 0; inline constexpr double frist_samples_max = 1440000; inline constexpr double vorzaehler_takte_min = 0; inline constexpr double vorzaehler_takte_max = 4; }
namespace erz_quittung { inline constexpr double strom_min = 1; inline constexpr double strom_max = 16; }
namespace takt { inline constexpr double takt_min = 1; inline constexpr double phrase_min = 1; }
namespace zustand_deck { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; inline constexpr double stretcher_fuell_min = -1; }
namespace e_graph_late { inline constexpr double strom_min = 1; inline constexpr double strom_max = 16; }
namespace zustand_chain { inline constexpr double order_min = 0; inline constexpr double order_max = 23; inline constexpr double slot_min = 1; inline constexpr double slot_max = 4; inline constexpr double on_min = 0; inline constexpr double on_max = 1; inline constexpr double mix_min = 0; inline constexpr double mix_max = 1; inline constexpr double asleep_min = 0; inline constexpr double asleep_max = 1; inline constexpr double leaving_min = 0; inline constexpr double leaving_max = 1; }
namespace e_chain_overload { inline constexpr double slot_min = 1; inline constexpr double slot_max = 4; }
namespace e_note { inline constexpr double quelle_min = 1; inline constexpr double quelle_max = 8; inline constexpr double ton_min = 0; inline constexpr double ton_max = 127; inline constexpr double vel_min = 0; inline constexpr double vel_max = 127; }
namespace e_pad { inline constexpr double quelle_min = 1; inline constexpr double quelle_max = 8; inline constexpr double kanal_min = 1; inline constexpr double kanal_max = 16; inline constexpr double ton_min = 0; inline constexpr double ton_max = 127; inline constexpr double vel_min = 0; inline constexpr double vel_max = 127; inline constexpr double spur_min = 1; inline constexpr double spur_max = 128; inline constexpr double ton_ziel_min = 0; inline constexpr double ton_ziel_max = 127; }
namespace e_seitenziel { inline constexpr double quelle_min = 0; inline constexpr double quelle_max = 8; }
namespace e_gelernt { inline constexpr double quelle_min = 0; inline constexpr double quelle_max = 8; inline constexpr double kanal_min = 1; inline constexpr double kanal_max = 16; inline constexpr double nr_min = 0; inline constexpr double nr_max = 127; inline constexpr double wert_min = 0; inline constexpr double wert_max = 127; inline constexpr double belegt_min = 0; inline constexpr double belegt_max = 1; }
namespace e_geladen { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; }
namespace e_rueckfall { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; }
namespace e_frist { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; }
namespace e_raster { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; }
namespace e_hotcue { inline constexpr double deck_min = 1; inline constexpr double deck_max = 4; inline constexpr double nr_min = 1; inline constexpr double nr_max = 8; }
namespace e_fx { inline constexpr double einheit_min = 1; inline constexpr double einheit_max = 2; inline constexpr double art_min = 0; inline constexpr double art_max = 12; inline constexpr double an_min = 0; inline constexpr double an_max = 1; }
namespace e_fx_zuweisung { inline constexpr double einheit_min = 1; inline constexpr double einheit_max = 3; inline constexpr double an_min = 0; inline constexpr double an_max = 1; }
namespace e_fx_routing { inline constexpr double routing_min = 0; inline constexpr double routing_max = 1; }
namespace e_container_quelle { inline constexpr double container_min = 1; inline constexpr double container_max = 9; inline constexpr double art_min = 0; inline constexpr double art_max = 3; }
namespace e_ext { inline constexpr double port_min = 1; inline constexpr double port_max = 6; inline constexpr double uhr_min = 0; inline constexpr double uhr_max = 1; inline constexpr double lauf_min = 0; inline constexpr double lauf_max = 2; inline constexpr double lead_min = 0; inline constexpr double lead_max = 24000; }
namespace e_ext_probe { inline constexpr double port_min = 1; inline constexpr double port_max = 6; inline constexpr double samples_min = -1; inline constexpr double samples_max = 24000; }
namespace zustand_arr { inline constexpr double status_min = 0; inline constexpr double status_max = 3; inline constexpr double loop_an_min = 0; inline constexpr double loop_an_max = 1; inline constexpr double metronom_an_min = 0; inline constexpr double metronom_an_max = 1; inline constexpr double limiter_db_min = -200; inline constexpr double limiter_db_max = 0; }
namespace zustand_arr_midi { inline constexpr double spur_min = 1; inline constexpr double spur_max = 128; }
namespace zustand_arr_tempo_karte { inline constexpr double zustand_min = 0; inline constexpr double zustand_max = 3; }
namespace zustand_mod { inline constexpr double nr_min = 1; inline constexpr double nr_max = 16; inline constexpr double wert_min = -1; inline constexpr double wert_max = 1; }
namespace zustand_zelle { inline constexpr double zelle_min = 0; inline constexpr double zelle_max = 16; inline constexpr double verwaist_min = 0; inline constexpr double verwaist_max = 1; inline constexpr double wartend_min = -1; inline constexpr double wartend_max = 16; }
namespace zustand_ins_host { inline constexpr double h_1_min = 1; inline constexpr double h_1_max = 1; inline constexpr double gesund_1_min = 0; inline constexpr double gesund_1_max = 1; inline constexpr double rundweg_1_min = -1; inline constexpr double rundweg_1_max = 16383; inline constexpr double h_2_min = 2; inline constexpr double h_2_max = 2; inline constexpr double gesund_2_min = 0; inline constexpr double gesund_2_max = 1; inline constexpr double rundweg_2_min = -1; inline constexpr double rundweg_2_max = 16383; inline constexpr double h_3_min = 3; inline constexpr double h_3_max = 3; inline constexpr double gesund_3_min = 0; inline constexpr double gesund_3_max = 1; inline constexpr double rundweg_3_min = -1; inline constexpr double rundweg_3_max = 16383; inline constexpr double h_4_min = 4; inline constexpr double h_4_max = 4; inline constexpr double gesund_4_min = 0; inline constexpr double gesund_4_max = 1; inline constexpr double rundweg_4_min = -1; inline constexpr double rundweg_4_max = 16383; inline constexpr double h_5_min = 5; inline constexpr double h_5_max = 5; inline constexpr double gesund_5_min = 0; inline constexpr double gesund_5_max = 1; inline constexpr double rundweg_5_min = -1; inline constexpr double rundweg_5_max = 16383; inline constexpr double h_6_min = 6; inline constexpr double h_6_max = 6; inline constexpr double gesund_6_min = 0; inline constexpr double gesund_6_max = 1; inline constexpr double rundweg_6_min = -1; inline constexpr double rundweg_6_max = 16383; inline constexpr double h_7_min = 7; inline constexpr double h_7_max = 7; inline constexpr double gesund_7_min = 0; inline constexpr double gesund_7_max = 1; inline constexpr double rundweg_7_min = -1; inline constexpr double rundweg_7_max = 16383; inline constexpr double h_8_min = 8; inline constexpr double h_8_max = 8; inline constexpr double gesund_8_min = 0; inline constexpr double gesund_8_max = 1; inline constexpr double rundweg_8_min = -1; inline constexpr double rundweg_8_max = 16383; inline constexpr double schluessel_da_min = 0; inline constexpr double schluessel_da_max = 1; }
namespace zustand_hall_pool { inline constexpr double an_min = 0; inline constexpr double an_max = 1; }
namespace zustand_spur_pool { inline constexpr double an_min = 0; inline constexpr double an_max = 1; inline constexpr double modus_min = 0; inline constexpr double modus_max = 2; }
namespace zustand_rec { inline constexpr double status_min = 0; inline constexpr double status_max = 4; }
namespace e_aufnahme { inline constexpr double spur_min = 0; inline constexpr double spur_max = 128; inline constexpr double status_min = 0; inline constexpr double status_max = 3; inline constexpr double art_min = 0; inline constexpr double art_max = 1; }
namespace e_freeze { inline constexpr double spur_min = 1; inline constexpr double spur_max = 128; inline constexpr double status_min = 0; inline constexpr double status_max = 2; }
namespace e_abgriff { inline constexpr double art_min = 0; inline constexpr double art_max = 3; inline constexpr double nr_min = 1; inline constexpr double nr_max = 128; inline constexpr double status_min = 0; inline constexpr double status_max = 2; }
namespace e_ins_host { inline constexpr double h_min = 1; inline constexpr double h_max = 8; inline constexpr double gesund_min = 0; inline constexpr double gesund_max = 1; }
namespace e_ins_mess { inline constexpr double h_min = 1; inline constexpr double h_max = 8; inline constexpr double rundweg_min = -1; inline constexpr double rundweg_max = 16383; }
namespace e_auto { inline constexpr double spur_min = 1; inline constexpr double spur_max = 128; inline constexpr double zustand_min = 0; inline constexpr double zustand_max = 1; }
namespace e_mitschnitt { inline constexpr double status_min = 0; inline constexpr double status_max = 1; }
namespace test_hand { inline constexpr double midi_roh_min = 0; inline constexpr double midi_roh_max = 1; }
}  // namespace bereich

namespace werte {
inline constexpr std::array<std::string_view, 6> quelle{"andreas", "cypher", "leitstand", "erzeuger", "werkstatt", "pruefstand"};
inline constexpr std::array<std::string_view, 21> mitschnitt_abgriff{"strom1", "strom_summe", "container/1", "container/2", "container/3", "container/4", "container/5", "container/6", "container/7", "container/8", "container/9", "container/1/vor_fader", "container/2/vor_fader", "container/3/vor_fader", "container/4/vor_fader", "container/5/vor_fader", "container/6/vor_fader", "container/7/vor_fader", "container/8/vor_fader", "container/9/vor_fader", "master"};
enum class Politik : std::int32_t { musik = 0, zustand = 1, raster = 2, takt = 3 };
enum class PolitikTeil : std::int32_t { musik = 0, zustand = 1 };
enum class Form : std::int32_t { linear = 0, s_kurve = 1 };
inline constexpr std::array<double, 5> raster_beats{0.25, 1.0, 4.0, 16.0, 32.0};
inline constexpr std::array<double, 16> fx_beats{0.25, 0.5, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0, 11.0, 12.0, 14.0, 16.0};
inline constexpr std::array<std::string_view, 10> fx_kanal{"deck/1", "deck/2", "pad/1", "pad/2", "place/5", "place/6", "place/7", "place/8", "loops/1", "master"};
inline constexpr std::array<std::string_view, 10> fx_kanal_12{"deck/1", "deck/2", "pad/1", "pad/2", "place/5", "place/6", "place/7", "place/8", "loops/1", "master"};
inline constexpr std::array<std::string_view, 9> fx_kanal_3{"deck/1", "deck/2", "pad/1", "pad/2", "place/5", "place/6", "place/7", "place/8", "loops/1"};
inline constexpr std::array<std::string_view, 42> graph_kanal{"deck/1", "deck/2", "pad/1", "pad/2", "place/5", "place/6", "place/7", "place/8", "loops/1", "fx/3", "fx/4", "master", "deck/1.2", "deck/1.3", "deck/1.4", "deck/2.2", "deck/2.3", "deck/2.4", "pad/1.2", "pad/1.3", "pad/1.4", "pad/2.2", "pad/2.3", "pad/2.4", "place/5.2", "place/5.3", "place/5.4", "place/6.2", "place/6.3", "place/6.4", "place/7.2", "place/7.3", "place/7.4", "place/8.2", "place/8.3", "place/8.4", "loops/1.2", "loops/1.3", "loops/1.4", "master.2", "master.3", "master.4"};
inline constexpr std::array<std::string_view, 49> graph_platz{"deck/1", "deck/2", "pad/1", "pad/2", "place/5", "place/6", "place/7", "place/8", "loops/1", "fx/3", "fx/4", "master", "strom/2", "strom/3", "strom/5", "strom/6", "strom/7", "strom/9", "strom/10", "deck/1.2", "deck/1.3", "deck/1.4", "deck/2.2", "deck/2.3", "deck/2.4", "pad/1.2", "pad/1.3", "pad/1.4", "pad/2.2", "pad/2.3", "pad/2.4", "place/5.2", "place/5.3", "place/5.4", "place/6.2", "place/6.3", "place/6.4", "place/7.2", "place/7.3", "place/7.4", "place/8.2", "place/8.3", "place/8.4", "loops/1.2", "loops/1.3", "loops/1.4", "master.2", "master.3", "master.4"};
enum class RollArt : std::int32_t { band_schatten = 0, puffer_keylock = 1 };
inline constexpr std::array<std::string_view, 4> auto_ziel{"fader", "pan", "mute", "solo"};
inline constexpr std::array<std::string_view, 1> urteil{"ok"};
enum class LedZustand : std::int32_t { aus = 0, an = 1, blinkt = 2, blinkt_schnell = 3 };
enum class ErzParameter : std::int32_t { begin = 0, end = 1, speed = 2, halbton = 3, cut = 4, attack = 5, release = 6, halten = 7, laenge_beats = 8, regler = 16, pan = 80, cutoff = 81, resonance = 82, hcutoff = 83, hresonance = 84, bandf = 85, bandq = 86, lpenv = 87, lpattack = 88, lpdecay = 89, lpsustain = 90, lprelease = 91, ftype = 92, shape = 93, distort = 94, crush = 95, coarse = 96, decay = 97, sustain = 98, room = 99, delay = 100, gain = 101, accelerate = 102, loop = 103, loop_begin = 104, loop_end = 105, nudge = 106, variante = 107, cc = 128 };
enum class ErzModus : std::int32_t { B = 66 };
enum class Status : std::int32_t { angenommen = 1, gestartet = 2, fertig = 3, verspaetet_verworfen = 4, verspaetet_ausgefuehrt = 5, abgelehnt = 6, abgebrochen = 7, storniert = 8 };
enum class StatusStand : std::int32_t { wartet = 1, laeuft = 2 };
enum class DeckStatus : std::int32_t { leer = 0, geladen = 1, laeuft = 2, loop = 3, roll = 4, rueckfall = 5 };
enum class Hoerweg : std::int32_t { direkt = 0, stretcher = 1, puffer = 2 };
inline constexpr std::array<std::string_view, 17> taste{"annehmen", "verwerfen", "cypher_vorschlag", "cypher_hoeren", "stopp", "freigabe", "urteil_gut", "urteil_daneben", "autonomie", "spielart", "laenge", "spielart_start", "basstausch", "kiste_laden", "kiste_wahl", "tempo_basis", "zuruf"};
inline constexpr std::array<std::string_view, 3> invariante_art{"sub_doppelt", "master_leer", "hoerschein"};
inline constexpr std::array<std::string_view, 3> protokollfehler_grund{"unbekannte_adresse", "falsche_typen", "protokoll"};
enum class NbZustand : std::int32_t { durchreichen = 0, schleife = 1, ausgeblendet = 2, rueckgabe = 3 };
inline constexpr std::array<std::string_view, 71> gruende{"zu_spaet", "regler_beim_menschen", "regler_verplant", "ueberlappung", "nur_hand", "nur_rampe", "unbekannter_regler", "unbekanntes_deck", "ausserhalb_bereich", "kein_hoerschein", "hoerschein_anderer_kanal", "hoerschein_anderer_inhalt", "hoerschein_anderes_tempo", "hoerschein_abgelaufen", "hoerschein_anderer_abschnitt", "ziel_ungehoert", "keine_stems", "hoerschein_nicht_sync", "hoerschein_pegel", "invariante_sub_doppelt", "invariante_master_leer", "deck_beruehrt", "deck_hoerbar", "deck_laeuft", "nicht_geladen", "material_fehlt", "pruefung", "budget_speicher", "budget_stretcher", "karte_voll", "tempo_rampe", "tempo_karte", "ki_gestoppt", "rechner_fehlt", "kein_stretcher", "autonomie", "form", "hand", "abbruch", "ki_stopp", "unbekannte_adresse", "falsche_typen", "protokoll", "grenze_sub", "neustart", "datei_fehlt", "format", "audio_fehlt", "zu_gross", "spur_bereich", "reserviert", "kein_eingang", "aufnahme_laeuft", "zu_viele_scharf", "eingang_fehlt", "kein_platz", "warp_maschine_fehlt", "nur_andreas", "auto_ziel_unbekannt", "laeuft", "host_fehlt", "kein_rueckweg", "belegt", "schreiber_ueberlauf", "zelle_leer", "live_ohne_container", "dj_doppelt", "send_ausser_modul", "zellen_ungueltig", "latenz", "zu_lang"};
}  // namespace werte

}  // namespace cypherdj::osc
