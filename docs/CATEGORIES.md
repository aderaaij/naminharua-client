# Occurrence categories

Every category and subcategory you can file a report under, as exposed by the
portal's own API. Lisbon City Council organises reports into **areas**
(categories), each containing **occurrence types** (subcategories). The type is
what actually routes your report to a department, so it is the one that matters.

**127 types across 12 areas.**

Pass either the numeric id or the slug to `--type`:

```sh
nmr report --type 262 --at 38.70757,-9.13640 --desc "..."
nmr report --type sacos-ou-outros-lixos-abandonados --at 38.70757,-9.13640 --desc "..."
nmr types --search ecoponto        # find one without reading this file
```

Portuguese is the council's own wording, reproduced verbatim — it is what the
portal stores and what a council worker reads. English is a hand-written gloss
for orientation only, maintained in `data/translations.json`.

`--search` and `--type` match English as well as Portuguese, so
`nmr types --search pothole` works without knowing the word "buraco".

## Areas

| # | Area | English | Types |
|---:|---|---|---:|
| 30 | [Animais em ambiente urbano](#animais-em-ambiente-urbano) | Animals in the urban environment | 3 |
| 14 | [Árvores e Espaços Verdes](#árvores-e-espaços-verdes) | Trees and Green Spaces | 9 |
| 34 | [Equipamentos Municipais - Cultura](#equipamentos-municipais---cultura) | Municipal Facilities – Culture | 1 |
| 15 | [Equipamentos Municipais - Desporto](#equipamentos-municipais---desporto) | Municipal Facilities – Sport | 1 |
| 35 | [Equipamentos Municipais - Educação](#equipamentos-municipais---educação) | Municipal Facilities – Education | 1 |
| 12 | [Estradas e Ciclovias](#estradas-e-ciclovias) | Roads and Cycle Lanes | 19 |
| 28 | [Habitação Municipal](#habitação-municipal) | Municipal Housing | 8 |
| 10 | [Higiene Urbana](#higiene-urbana) | Urban Sanitation (waste and street cleaning) | 42 |
| 11 | [Iluminação Pública](#iluminação-pública) | Public Lighting | 7 |
| 5 | [Passeios e Acessibilidades](#passeios-e-acessibilidades) | Pavements and Accessibility | 16 |
| 21 | [Saneamento](#saneamento) | Sewerage and Drainage | 7 |
| 16 | [Segurança Pública e Ruído](#segurança-pública-e-ruído) | Public Safety and Noise | 13 |

## Animais em ambiente urbano

*Animals in the urban environment*

Area id `30` · 3 type(s)

| id | Subcategory (PT) | English | `--type` slug |
|---:|---|---|---|
| 476 | Recolha de animais de pequeno e médio porte mortos ou acidentados, na via pública | Collection of small and medium-sized animals, dead or injured, on the public highway | `recolha-de-animais-de-pequeno-e-medio-porte-mortos-ou-acidentados-na-via-publica` |
| 479 | Recolha de animais de pequeno e médio porte mortos ou doentes em propriedade privada | Collection of small and medium-sized animals, dead or sick, on private property | `recolha-de-animais-de-pequeno-e-medio-porte-mortos-ou-doentes-em-propriedade-privada` |
| 463 | Recolha de animais de pequeno e médio porte vivos na via pública | Collection of live small and medium-sized animals on the public highway | `recolha-de-animais-de-pequeno-e-medio-porte-vivos-na-via-publica` |

## Árvores e Espaços Verdes

*Trees and Green Spaces*

Area id `14` · 9 type(s)

| id | Subcategory (PT) | English | `--type` slug |
|---:|---|---|---|
| 1282 | Árvores – Plantação | Trees – Planting | `arvores-plantacao` |
| 30 | Árvores, arbustos ou relva - Manutenção | Trees, shrubs or grass – Maintenance | `arvores-arbustos-ou-relva-manutencao` |
| 543 | Bebedouros, Chafariz, Fontanário ou Lago - Manutenção | Drinking fountains, ornamental fountains or ponds – Maintenance | `bebedouros-chafariz-fontanario-ou-lago-manutencao` |
| 26 | Cercas, vedações e outras estruturas - Manutenção | Fences, enclosures and other structures – Maintenance | `cercas-vedacoes-e-outras-estruturas-manutencao` |
| 864 | Colocação de novo mobiliário urbano | Installation of new street furniture | `colocacao-de-novo-mobiliario-urbano` |
| 907 | Hortas urbanas - Manutenção | Urban allotments – Maintenance | `hortas-urbanas-manutencao` |
| 484 | Mesas, bancos ou outro mobiliário urbano - Manutenção | Tables, benches or other street furniture – Maintenance | `mesas-bancos-ou-outro-mobiliario-urbano-manutencao` |
| 120 | Parques Infantis e Juvenis - Manutenção | Children's and youth playgrounds – Maintenance | `parques-infantis-e-juvenis-manutencao` |
| 35 | Rede de rega - Manutenção | Irrigation system – Maintenance | `rede-de-rega-manutencao` |

## Equipamentos Municipais - Cultura

*Municipal Facilities – Culture*

Area id `34` · 1 type(s)

| id | Subcategory (PT) | English | `--type` slug |
|---:|---|---|---|
| 1235 | Escultura - Manutenção | Sculpture – Maintenance | `escultura-manutencao` |

## Equipamentos Municipais - Desporto

*Municipal Facilities – Sport*

Area id `15` · 1 type(s)

| id | Subcategory (PT) | English | `--type` slug |
|---:|---|---|---|
| 111 | Manutenção e/ou reparação | Maintenance and/or repair (sports facilities) | `manutencao-e-ou-reparacao` |

## Equipamentos Municipais - Educação

*Municipal Facilities – Education*

Area id `35` · 1 type(s)

| id | Subcategory (PT) | English | `--type` slug |
|---:|---|---|---|
| 521 | Manutenção e/ou reparação | Maintenance and/or repair (school buildings) | `manutencao-e-ou-reparacao--equipamentos-municipais-educacao` |

## Estradas e Ciclovias

*Roads and Cycle Lanes*

Area id `12` · 19 type(s)

| id | Subcategory (PT) | English | `--type` slug |
|---:|---|---|---|
| 1010 | Abatimentos superficiais | Surface subsidence (road) | `abatimentos-superficiais` |
| 36 | Buraco na faixa de rodagem - Betuminoso | Pothole in the carriageway – Asphalt | `buraco-na-faixa-de-rodagem-betuminoso` |
| 660 | Buraco na faixa de rodagem - Cubos | Pothole in the carriageway – Stone setts | `buraco-na-faixa-de-rodagem-cubos` |
| 1244 | Ciclovia - Manutenção | Cycle lane – Maintenance | `ciclovia-manutencao` |
| 1241 | Ciclovias- Nova | Cycle lanes – New | `ciclovias-nova` |
| 531 | Concessionárias - Danos e obras | Utility companies – Damage and works | `concessionarias-danos-e-obras` |
| 595 | Dispositivos de segurança (balizadores, lombas e bandas sonoras) - Manutenção | Safety devices (bollard markers, speed humps and rumble strips) – Maintenance | `dispositivos-de-seguranca-balizadores-lombas-e-bandas-sonoras-manutencao` |
| 1042 | Dispositivos de segurança (balizadores, lombas e bandas sonoras) - Novo | Safety devices (bollard markers, speed humps and rumble strips) – New | `dispositivos-de-seguranca-balizadores-lombas-e-bandas-sonoras-novo` |
| 1254 | Estacionamento de motas - Novo, remoção e reposicionamento | Motorcycle parking – New, removal and repositioning | `estacionamento-de-motas-novo-remocao-e-reposicionamento` |
| 1279 | Estacionamento de velocípedes - Manutenção | Bicycle parking – Maintenance | `estacionamento-de-velocipedes-manutencao` |
| 1252 | Estacionamento de velocípedes - Novo ou remoção | Bicycle parking – New or removal | `estacionamento-de-velocipedes-novo-ou-remocao` |
| 155 | Semáforos - Manutenção | Traffic lights – Maintenance | `semaforos-manutencao` |
| 1280 | Semáforos - Novo | Traffic lights – New | `semaforos-novo` |
| 1289 | Separadores de faixa de rodagem - Manutenção | Carriageway dividers and central reservations – Maintenance | `separadores-de-faixa-de-rodagem-manutencao` |
| 158 | Sinalização horizontal e passadeiras - Manutenção | Road markings and pedestrian crossings – Maintenance | `sinalizacao-horizontal-e-passadeiras-manutencao` |
| 593 | Sinalização horizontal e passadeiras - Novo, remoção e reposicionamento | Road markings and pedestrian crossings – New, removal and repositioning | `sinalizacao-horizontal-e-passadeiras-novo-remocao-e-reposicionamento` |
| 959 | Sinalização vertical incluindo informativa - Manutenção | Road signs including information signs – Maintenance | `sinalizacao-vertical-incluindo-informativa-manutencao` |
| 594 | Sinalização vertical incluindo informativa - Novo, remoção e reposicionamento | Road signs including information signs – New, removal and repositioning | `sinalizacao-vertical-incluindo-informativa-novo-remocao-e-reposicionamento` |
| 592 | Viadutos, passagens superiores e inferiores - Manutenção | Viaducts, overpasses and underpasses – Maintenance | `viadutos-passagens-superiores-e-inferiores-manutencao` |

## Habitação Municipal

*Municipal Housing*

Area id `28` · 8 type(s)

| id | Subcategory (PT) | English | `--type` slug |
|---:|---|---|---|
| 206 | Emparedamento ou entaipamento | Walling up or boarding up a vacant property | `emparedamento-ou-entaipamento` |
| 223 | Gebalis - Manutenção ou reparação | Gebalis (municipal housing manager) – Maintenance or repair | `gebalis-manutencao-ou-reparacao` |
| 196 | Infiltração | Water ingress / damp penetration | `infiltracao` |
| 205 | Manutenção ou reparação | Maintenance or repair | `manutencao-ou-reparacao` |
| 211 | Reparação de instalação elétrica na zona de serviços comuns | Electrical repairs in communal areas | `reparacao-de-instalacao-eletrica-na-zona-de-servicos-comuns` |
| 1347 | Reparação de torneiras e/ou canalizações | Repair of taps and/or plumbing | `reparacao-de-torneiras-e-ou-canalizacoes` |
| 208 | Reparação ou mudança de fechadura e caixas de correio | Repair or replacement of locks and letterboxes | `reparacao-ou-mudanca-de-fechadura-e-caixas-de-correio` |
| 204 | Rotura e/ou desentupimento | Burst pipe and/or unblocking | `rotura-e-ou-desentupimento` |

## Higiene Urbana

*Urban Sanitation (waste and street cleaning)*

Area id `10` · 42 type(s)

| id | Subcategory (PT) | English | `--type` slug |
|---:|---|---|---|
| 419 | Alteração da periodicidade da recolha de ecoponto ou vidrão | Change collection frequency for a recycling point or bottle bank | `alteracao-da-periodicidade-da-recolha-de-ecoponto-ou-vidrao` |
| 54 | Arranjo de papeleiras | Litter bin repair | `arranjo-de-papeleiras` |
| 447 | Contentor coletivo (4 rodas) fora do local | Communal bin (4-wheel) out of place | `contentor-coletivo-4-rodas-fora-do-local` |
| 446 | Contentor de pequena capacidade (2 rodas) abandonado na via | Small bin (2-wheel) abandoned on the street | `contentor-de-pequena-capacidade-2-rodas-abandonado-na-via` |
| 972 | Contentor de pequena capacidade (2 rodas) desaparecido | Small bin (2-wheel) missing | `contentor-de-pequena-capacidade-2-rodas-desaparecido` |
| 53 | Contentores de resíduos danificados | Damaged waste bins | `contentores-de-residuos-danificados` |
| 452 | Contentores na via pública fora do horário regulamentar | Bins left on the street outside permitted hours | `contentores-na-via-publica-fora-do-horario-regulamentar` |
| 1102 | Corte de ervas em passeios | Weed cutting on pavements | `corte-de-ervas-em-passeios` |
| 460 | Desbaratização na via pública ou coletores | Cockroach control on the street or in sewers | `desbaratizacao-na-via-publica-ou-coletores` |
| 465 | Desratização na via pública ou coletores | Rat control on the street or in sewers | `desratizacao-na-via-publica-ou-coletores` |
| 97 | Entulhos, objetos volumosos, resíduos de jardim ou perigosos abandonados na via pública | Rubble, bulky items, garden or hazardous waste dumped on the public highway | `entulhos-objetos-volumosos-residuos-de-jardim-ou-perigosos-abandonados-na-via-publica` |
| 445 | Falta de despejo do contentor de pequena capacidade (2 rodas) ou sacos (municipais) | Small bin (2-wheel) or municipal sacks not emptied | `falta-de-despejo-do-contentor-de-pequena-capacidade-2-rodas-ou-sacos-municipais` |
| 98 | Grafitis | Graffiti | `grafitis` |
| 99 | Insalubridade em propriedades ou terrenos | Unsanitary conditions on properties or land | `insalubridade-em-propriedades-ou-terrenos` |
| 415 | Lavagem de ecoponto ou vidrão | Washing of a recycling point or bottle bank | `lavagem-de-ecoponto-ou-vidrao` |
| 101 | Limpeza da via pública (Despejo de papeleira, varredura e lavagem da via pública) | Street cleaning (emptying litter bins, sweeping and washing the street) | `limpeza-da-via-publica-despejo-de-papeleira-varredura-e-lavagem-da-via-publica` |
| 104 | Limpeza de dejetos caninos | Dog fouling clean-up | `limpeza-de-dejetos-caninos` |
| 430 | Outras situações de sacos, pilhões, fitas ou papeleiras | Other issues with sacks, battery banks, straps or litter bins | `outras-situacoes-de-sacos-pilhoes-fitas-ou-papeleiras` |
| 266 | Pedido de apoio a evento | Request for event support | `pedido-de-apoio-a-evento` |
| 435 | Pedido de autorização para manter contentor na via pública | Request permission to keep a bin on the street | `pedido-de-autorizacao-para-manter-contentor-na-via-publica` |
| 458 | Pedido de contentor de média capacidade (4 rodas) | Request a medium bin (4-wheel) | `pedido-de-contentor-de-media-capacidade-4-rodas` |
| 459 | Pedido de contentor de pequena capacidade (2 rodas) | Request a small bin (2-wheel) | `pedido-de-contentor-de-pequena-capacidade-2-rodas` |
| 426 | Pedido de despejo de contentor coletivo (4 rodas) | Request emptying of a communal bin (4-wheel) | `pedido-de-despejo-de-contentor-coletivo-4-rodas` |
| 414 | Pedido de despejo de ecoponto ou vidrão | Request emptying of a recycling point or bottle bank | `pedido-de-despejo-de-ecoponto-ou-vidrao` |
| 440 | Pedido de despejo de pilhão | Request emptying of a battery collection bank | `pedido-de-despejo-de-pilhao` |
| 416 | Pedido de Instalação de ecoponto ou vidrão | Request installation of a recycling point or bottle bank | `pedido-de-instalacao-de-ecoponto-ou-vidrao` |
| 433 | Pedido de integração em recolha seletiva | Request to join separated recycling collection | `pedido-de-integracao-em-recolha-seletiva` |
| 422 | Pedido de integração na remoção de resíduos orgânicos | Request to join organic waste collection | `pedido-de-integracao-na-remocao-de-residuos-organicos` |
| 427 | Pedido de lavagem de contentor coletivo | Request washing of a communal bin | `pedido-de-lavagem-de-contentor-coletivo` |
| 424 | Pedido de lavagem de contentor para resíduos orgânicos | Request washing of an organic waste bin | `pedido-de-lavagem-de-contentor-para-residuos-organicos` |
| 429 | Pedido de papeleira | Request a litter bin | `pedido-de-papeleira` |
| 438 | Pedido de pilhão | Request a battery collection bank | `pedido-de-pilhao` |
| 456 | Pedido de retirada ou devolução de contentor de média capacidade (4 rodas) | Request removal or return of a medium bin (4-wheel) | `pedido-de-retirada-ou-devolucao-de-contentor-de-media-capacidade-4-rodas` |
| 437 | Pedido de sacos para resíduos | Request waste sacks | `pedido-de-sacos-para-residuos` |
| 265 | Reclamações no âmbito da recolha diária de resíduos sólidos urbanos | Complaints about daily household waste collection | `reclamacoes-no-ambito-da-recolha-diaria-de-residuos-solidos-urbanos` |
| 259 | Remoção Seletivas - Remoção pontual de papel/cartão | Recycling removal – One-off paper/cardboard collection | `remocao-seletivas-remocao-pontual-de-papel-cartao` |
| 258 | Remoção-Jardins-Pedido de recolha | Removal – Garden waste – Collection request | `remocao-jardins-pedido-de-recolha` |
| 256 | Remoção-Monstros-Pedido de recolha | Removal – Bulky waste ('monstros') – Collection request | `remocao-monstros-pedido-de-recolha` |
| 257 | Remoção-RCD-Pedido de recolha | Removal – Construction and demolition waste – Collection request | `remocao-rcd-pedido-de-recolha` |
| 55 | Resíduos em torno de ecoponto e vidrões | Waste dumped around recycling points and bottle banks | `residuos-em-torno-de-ecoponto-e-vidroes` |
| 262 | Sacos ou outros lixos abandonados | Abandoned bin bags or other litter | `sacos-ou-outros-lixos-abandonados` |
| 442 | Substituição ou reparação de ecoponto, vidrão ou ecoilha danificados | Replacement or repair of a damaged recycling point, bottle bank or recycling island | `substituicao-ou-reparacao-de-ecoponto-vidrao-ou-ecoilha-danificados` |

## Iluminação Pública

*Public Lighting*

Area id `11` · 7 type(s)

| id | Subcategory (PT) | English | `--type` slug |
|---:|---|---|---|
| 73 | Arruamento às escuras | Street in darkness | `arruamento-as-escuras` |
| 1151 | Arruamento com luz insuficiente | Street with insufficient light | `arruamento-com-luz-insuficiente` |
| 74 | Candeeiro apagado | Street lamp out | `candeeiro-apagado` |
| 1149 | Candeeiro com luz intermitente | Street lamp flickering | `candeeiro-com-luz-intermitente` |
| 1150 | Candeeiro danificado (caído, partido, cabos elétricos à vista, falta de portinhola, etc) | Street lamp damaged (fallen, broken, exposed electrical cables, missing access cover, etc.) | `candeeiro-danificado-caido-partido-cabos-eletricos-a-vista-falta-de-portinhola-etc` |
| 82 | Monumento - Manutenção em iluminação | Monument – Lighting maintenance | `monumento-manutencao-em-iluminacao` |
| 77 | Outras situações | Other situations | `outras-situacoes` |

## Passeios e Acessibilidades

*Pavements and Accessibility*

Area id `5` · 16 type(s)

| id | Subcategory (PT) | English | `--type` slug |
|---:|---|---|---|
| 1262 | Abatimentos superficiais | Surface subsidence (pavement) | `abatimentos-superficiais--passeios-e-acessibilidades` |
| 965 | Abrigos concessionados de paragens de transportes públicos - Manutenção | Contracted public transport stop shelters – Maintenance | `abrigos-concessionados-de-paragens-de-transportes-publicos-manutencao` |
| 7 | Acessos para cidadãos com mobilidade reduzida | Access for citizens with reduced mobility | `acessos-para-cidadaos-com-mobilidade-reduzida` |
| 953 | Buraco no passeio - Betão ou outros revestimentos | Hole in the pavement – Concrete or other surfacing | `buraco-no-passeio-betao-ou-outros-revestimentos` |
| 653 | Calçada artística - Manutenção | Decorative calçada stone paving – Maintenance | `calcada-artistica-manutencao` |
| 963 | Caleira danificada em passeios | Damaged drainage channel in a pavement | `caleira-danificada-em-passeios` |
| 645 | Colocação de novo mobiliário urbano | Installation of new street furniture | `colocacao-de-novo-mobiliario-urbano--passeios-e-acessibilidades` |
| 646 | Colocação de novos pilaretes | Installation of new bollards | `colocacao-de-novos-pilaretes` |
| 1053 | Concessionárias - Danos e obras | Utility companies – Damage and works | `concessionarias-danos-e-obras--passeios-e-acessibilidades` |
| 1064 | Corrimãos, guardas ou gradeamentos - Manutenção | Handrails, guardrails or railings – Maintenance | `corrimaos-guardas-ou-gradeamentos-manutencao` |
| 506 | Descalcetamento do passeio | Loose or missing pavement cobbles | `descalcetamento-do-passeio` |
| 40 | Lancil danificado ou em falta | Kerbstone damaged or missing | `lancil-danificado-ou-em-falta` |
| 588 | Marcos e bocas de incêndio (Fuga de água) | Fire hydrants (water leak) | `marcos-e-bocas-de-incendio-fuga-de-agua` |
| 102 | Mesas, bancos ou outro mobiliário urbano - Manutenção | Tables, benches or other street furniture – Maintenance | `mesas-bancos-ou-outro-mobiliario-urbano-manutencao--passeios-e-acessibilidades` |
| 51 | Pilaretes - Manutenção | Bollards – Maintenance | `pilaretes-manutencao` |
| 106 | Placa toponímica danificada ou em falta | Street name plate damaged or missing | `placa-toponimica-danificada-ou-em-falta` |

## Saneamento

*Sewerage and Drainage*

Area id `21` · 7 type(s)

| id | Subcategory (PT) | English | `--type` slug |
|---:|---|---|---|
| 136 | Entupimento de sarjeta ou sumidouro | Blocked gully or storm drain | `entupimento-de-sarjeta-ou-sumidouro` |
| 1276 | Fuga de água potável em espaço público (EPAL) | Drinking water leak in a public space (EPAL) | `fuga-de-agua-potavel-em-espaco-publico-epal` |
| 139 | Grelha de sumidouro danificada ou em falta | Storm drain grating damaged or missing | `grelha-de-sumidouro-danificada-ou-em-falta` |
| 134 | Inundação em espaço público ou esgoto na via (exceto fuga de água) | Flooding in a public space, or sewage on the street (excluding water leaks) | `inundacao-em-espaco-publico-ou-esgoto-na-via-exceto-fuga-de-agua` |
| 1269 | Obstrução de coletor/ramal de esgoto | Blocked sewer main or connection | `obstrucao-de-coletor-ramal-de-esgoto` |
| 140 | Sarjeta danificada | Damaged gully | `sarjeta-danificada` |
| 141 | Tampa de esgoto danificada ou desnivelada | Manhole cover damaged or uneven | `tampa-de-esgoto-danificada-ou-desnivelada` |

## Segurança Pública e Ruído

*Public Safety and Noise*

Area id `16` · 13 type(s)

| id | Subcategory (PT) | English | `--type` slug |
|---:|---|---|---|
| 1133 | Edifício, muro, escarpa ou talude degradado | Degraded building, wall, escarpment or embankment | `edificio-muro-escarpa-ou-talude-degradado` |
| 12 | Estacionamento abusivo prolongado (há mais de 30 dias) | Prolonged illegal parking (more than 30 days) | `estacionamento-abusivo-prolongado-ha-mais-de-30-dias` |
| 648 | Fiscalização ambiental | Environmental enforcement | `fiscalizacao-ambiental` |
| 1139 | Fiscalização de alojamento locais (turísticos) | Short-term tourist rental enforcement | `fiscalizacao-de-alojamento-locais-turisticos` |
| 1140 | Fiscalização de animais (sem documentos, excesso, insalubridade e ruído) | Animal enforcement (undocumented, excessive numbers, unsanitary conditions and noise) | `fiscalizacao-de-animais-sem-documentos-excesso-insalubridade-e-ruido` |
| 146 | Fiscalização de estabelecimentos comerciais - horário e ruído música | Commercial premises enforcement – opening hours and music noise | `fiscalizacao-de-estabelecimentos-comerciais-horario-e-ruido-musica` |
| 1138 | Fiscalização de insalubridade em propriedades/terrenos/via pública | Unsanitary conditions enforcement on properties, land or the public highway | `fiscalizacao-de-insalubridade-em-propriedades-terrenos-via-publica` |
| 1273 | Fiscalização de trânsito | Traffic enforcement | `fiscalizacao-de-transito` |
| 1136 | Fiscalização de venda ambulante | Street vending enforcement | `fiscalizacao-de-venda-ambulante` |
| 1072 | Obras ilegais - Edificado, via pública e ruído | Illegal building works – Buildings, public highway and noise | `obras-ilegais-edificado-via-publica-e-ruido` |
| 150 | Ocupação ilegal de edificado municipal | Illegal occupation of municipal buildings | `ocupacao-ilegal-de-edificado-municipal` |
| 145 | Ocupação ilegal de via pública | Illegal occupation of the public highway | `ocupacao-ilegal-de-via-publica` |
| 485 | Viaturas abandonadas | Abandoned vehicles | `viaturas-abandonadas` |

## Wording reused across areas

5 subcategories share their exact wording with a subcategory in
another area, and route to a different department. The slug of the second is
suffixed with its area so `--type` can never resolve one to the other silently;
passing the bare shared wording to `--type` is an error listing both.

| Subcategory | Area | id | `--type` slug |
|---|---|---:|---|
| Manutenção e/ou reparação | Equipamentos Municipais - Desporto | 111 | `manutencao-e-ou-reparacao` |
| ↳ same wording | Equipamentos Municipais - Educação | 521 | `manutencao-e-ou-reparacao--equipamentos-municipais-educacao` |
| Abatimentos superficiais | Estradas e Ciclovias | 1010 | `abatimentos-superficiais` |
| ↳ same wording | Passeios e Acessibilidades | 1262 | `abatimentos-superficiais--passeios-e-acessibilidades` |
| Colocação de novo mobiliário urbano | Árvores e Espaços Verdes | 864 | `colocacao-de-novo-mobiliario-urbano` |
| ↳ same wording | Passeios e Acessibilidades | 645 | `colocacao-de-novo-mobiliario-urbano--passeios-e-acessibilidades` |
| Concessionárias - Danos e obras | Estradas e Ciclovias | 531 | `concessionarias-danos-e-obras` |
| ↳ same wording | Passeios e Acessibilidades | 1053 | `concessionarias-danos-e-obras--passeios-e-acessibilidades` |
| Mesas, bancos ou outro mobiliário urbano - Manutenção | Árvores e Espaços Verdes | 484 | `mesas-bancos-ou-outro-mobiliario-urbano-manutencao` |
| ↳ same wording | Passeios e Acessibilidades | 102 | `mesas-bancos-ou-outro-mobiliario-urbano-manutencao--passeios-e-acessibilidades` |

---

Generated from the portal taxonomy fetched 2026-07-28T15:56:31.099Z.
Regenerate with `npm run docs:categories -- --refresh`.
