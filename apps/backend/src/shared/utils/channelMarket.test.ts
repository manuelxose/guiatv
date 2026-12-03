import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyChannelMarket } from './channelMarket';
import { buildChannelIdentityMetadata } from './tvMetadata';

// Real production channels (inventory of 3 Dec 2026): [id, name, type, sourceIds, expected scope].
const CASES: Array<[string, string, string, string[], string]> = [
  ['la_1', 'LA 1', 'TDT', ['la_1', 'la1_es'], 'national_tdt'],
  ['antena_3', 'Antena 3', 'TDT', ['antena_3', 'antena3_es'], 'national_tdt'],
  ['la_sexta', 'La Sexta', 'TDT', ['la_sexta', 'lasexta_es'], 'national_tdt'],
  ['telecinco', 'Telecinco', 'TDT', ['telecinco', 'telecinco_es'], 'national_tdt'],
  ['squirrel', 'Squirrel', 'Cable', ['squirrel'], 'national_tdt'],
  ['tv3_tv', 'TV3.TV', 'OTT', ['tv3_tv', 'TV3.TV'], 'regional'],
  ['etb_1', 'ETB 1', 'Autonomico', ['etb_1', 'etb1_es'], 'regional'],
  ['telemadrid', 'Telemadrid', 'Autonomico', ['telemadrid'], 'regional'],
  ['canal_33', 'Canal 33', 'OTT', ['canal_33', 'canal33_es'], 'regional'],
  ['movistar_plus', 'Movistar Plus+', 'Movistar', ['movistar_plus'], 'spanish_pay'],
  ['dazn_1', 'DAZN 1', 'Cable', ['dazn_1'], 'spanish_pay'],
  ['axn', 'AXN', 'Cable', ['axn', 'axn_es'], 'spanish_pay'],
  ['disney_channel', 'Disney Channel', 'OTT', ['disney_channel', 'disneychannel_es'], 'spanish_pay'],
  ['historia', 'Historia', 'OTT', ['historia', 'historia_es'], 'spanish_pay'],
  ['france24_fr', 'FRANCE24 (FR)', 'OTT', ['france24_fr', 'france24_fr_es'], 'foreign'],
  ['tv5monde', 'TV5MONDE', 'OTT', ['tv5monde', 'tv5monde_es'], 'foreign'],
  ['cnn_int', 'CNN Int', 'Cable', ['cnn_int'], 'foreign'],
  ['deutsche_welle', 'Deutsche Welle', 'OTT', ['deutsche_welle'], 'foreign'],
  ['euronews_tv', 'Euronews.TV', 'OTT', ['euronews_tv', 'Euronews.TV'], 'foreign'],
  ['al_jazeera_english', 'Al Jazeera English', 'OTT', ['al_jazeera_english', 'aljazeeraenglish_es'], 'foreign'],
  ['caracol_tv', 'Caracol TV', 'Cable', ['caracol_tv'], 'foreign'],
  ['ptv_cordoba_tv', 'PTV_Cordoba.TV', 'OTT', ['ptv_cordoba_tv', 'PTV_Cordoba.TV'], 'local'],
  ['condavision_tv', 'Condavision.TV', 'OTT', ['condavision_tv', 'Condavision.TV'], 'local'],
  ['xarxa_tv_girona_tv', 'Xarxa_TV_Girona.TV', 'OTT', ['xarxa_tv_girona_tv', 'Xarxa_TV_Girona.TV'], 'local'],
  ['levante_tv', 'Levante TV', 'OTT', ['levante_tv', 'Levante TV'], 'local'],
  ['rtve_cocina_tv', 'RTVE_Cocina.TV', 'OTT', ['rtve_cocina_tv', 'RTVE_Cocina.TV'], 'spanish_ott'],
  ['mitele_calle_tv', 'Mitele_Calle.TV', 'OTT', ['mitele_calle_tv', 'Mitele_Calle.TV'], 'spanish_ott'],
  ['pluto_tv_cine', 'Pluto TV Cine.TV', 'OTT', ['Pluto_TV_Cine.TV'], 'spanish_ott'],
  ['laliga_sevilla_fc', 'LaLiga Sevilla FC', 'OTT', ['laliga_sevilla_fc'], 'spanish_ott'],
];

for (const [id, name, type, sourceIds, expected] of CASES) {
  test(`classifyChannelMarket puts ${name} in ${expected}`, () => {
    assert.equal(classifyChannelMarket({ id, name, type, sourceIds }), expected);
  });
}

test('buildChannelIdentityMetadata exposes the classified market scope', () => {
  assert.equal(buildChannelIdentityMetadata({ name: 'LA 1', sourceId: 'la1_es' }).market.scope, 'national_tdt');
  assert.equal(buildChannelIdentityMetadata({ name: 'FRANCE24 (FR)', sourceId: 'france24_fr_es' }).market.scope, 'foreign');
});
