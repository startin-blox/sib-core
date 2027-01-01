# Coverage of the specs

Which parts of `src/` the specs execute, and which they do not.

## How to run it again

```sh
npm install
npm run test:coverage                                  # every spec
npm run test:coverage -- cypress/e2e/unit/store.cy.ts  # a few specs
```

The script copies the repository to `coverage/work`, instruments `src/`,
builds `dist/` from it, runs the specs against that copy and rewrites this
file. The normal run (`npm test`, `node .factory/test.mjs`) is unchanged:
nothing is instrumented outside a coverage run.

## What was measured

- 87 specs of `cypress/e2e/unit` and `cypress/e2e/e2e`.
- The unit specs import `src/` directly; the pages of the e2e specs load the
  `dist/` build of the same instrumented `src/`.
- Statements, functions and branches of every file of `src/`, in percent.
- Every run of the specs passed.

| Total | Files | Statements | Functions | Branches | Lines |
| --- | --- | --- | --- | --- | --- |
| `src/` | 150 | 4640/7383 (62.8%) | 1095/1649 (66.4%) | 2540/4555 (55.8%) | 4344/6829 (63.6%) |

## Result by folder

| Folder | Files | Statements | Functions | Branches | Lines |
| --- | --- | --- | --- | --- | --- |
| `src` | 7 | 187/400 (46.8%) | 39/89 (43.8%) | 75/219 (34.2%) | 177/375 (47.2%) |
| `src/components` | 13 | 569/1097 (51.9%) | 152/233 (65.2%) | 328/737 (44.5%) | 540/1010 (53.5%) |
| `src/libs` | 12 | 455/672 (67.7%) | 99/137 (72.3%) | 245/399 (61.4%) | 409/585 (69.9%) |
| `src/libs/provider-registry` | 1 | 6/16 (37.5%) | 3/10 (30.0%) | 1/4 (25.0%) | 6/16 (37.5%) |
| `src/libs/store` | 2 | 69/74 (93.2%) | 13/13 (100.0%) | 35/41 (85.4%) | 69/73 (94.5%) |
| `src/libs/store/auth` | 3 | 39/99 (39.4%) | 10/25 (40.0%) | 18/60 (30.0%) | 38/98 (38.8%) |
| `src/libs/store/cache` | 4 | 406/444 (91.4%) | 106/118 (89.8%) | 172/190 (90.5%) | 373/399 (93.5%) |
| `src/libs/store/comunica` | 2 | 0/180 (0.0%) | 0/78 (0.0%) | 0/44 (0.0%) | 0/172 (0.0%) |
| `src/libs/store/contexts` | 1 | 32/39 (82.1%) | 9/13 (69.2%) | 6/12 (50.0%) | 28/34 (82.4%) |
| `src/libs/store/impl/dataspace-connector` | 3 | 147/695 (21.2%) | 20/83 (24.1%) | 98/475 (20.6%) | 145/686 (21.1%) |
| `src/libs/store/impl/federated-catalogue` | 4 | 339/585 (57.9%) | 46/77 (59.7%) | 200/409 (48.9%) | 325/561 (57.9%) |
| `src/libs/store/impl/federated-catalogue-dcp` | 4 | 195/221 (88.2%) | 35/45 (77.8%) | 176/227 (77.5%) | 178/196 (90.8%) |
| `src/libs/store/impl/ldp` | 4 | 480/575 (83.5%) | 93/111 (83.8%) | 326/432 (75.5%) | 446/514 (86.8%) |
| `src/libs/store/platform` | 1 | 19/29 (65.5%) | 16/24 (66.7%) | 9/15 (60.0%) | 19/28 (67.9%) |
| `src/libs/store/search` | 3 | 170/301 (56.5%) | 32/64 (50.0%) | 57/123 (46.3%) | 163/289 (56.4%) |
| `src/libs/store/semantizer` | 6 | 78/91 (85.7%) | 21/27 (77.8%) | 10/20 (50.0%) | 76/87 (87.4%) |
| `src/libs/store/shared` | 1 | 3/3 (100.0%) | 3/3 (100.0%) | 6/6 (100.0%) | 3/3 (100.0%) |
| `src/libs/store/shared/options` | 2 | 22/29 (75.9%) | 6/8 (75.0%) | 17/29 (58.6%) | 20/27 (74.1%) |
| `src/mixins` | 19 | 763/887 (86.0%) | 159/181 (87.8%) | 471/598 (78.8%) | 713/806 (88.5%) |
| `src/new-widgets` | 3 | 88/90 (97.8%) | 19/21 (90.5%) | 35/36 (97.2%) | 79/81 (97.5%) |
| `src/new-widgets/attributeMixins` | 9 | 19/21 (90.5%) | 10/12 (83.3%) | 3/4 (75.0%) | 19/21 (90.5%) |
| `src/new-widgets/callbackMixins` | 4 | 68/114 (59.6%) | 24/34 (70.6%) | 20/40 (50.0%) | 66/108 (61.1%) |
| `src/new-widgets/templateAdditionMixins` | 4 | 29/29 (100.0%) | 8/8 (100.0%) | 9/12 (75.0%) | 26/26 (100.0%) |
| `src/new-widgets/templates` | 6 | 47/47 (100.0%) | 42/42 (100.0%) | 57/71 (80.3%) | 47/47 (100.0%) |
| `src/new-widgets/templatesDependencies` | 23 | 345/434 (79.5%) | 117/134 (87.3%) | 148/229 (64.6%) | 322/397 (81.1%) |
| `src/new-widgets/valueTransformationMixins` | 7 | 62/63 (98.4%) | 13/13 (100.0%) | 17/30 (56.7%) | 54/54 (100.0%) |
| `src/widgets` | 2 | 3/148 (2.0%) | 0/46 (0.0%) | 1/93 (1.1%) | 3/136 (2.2%) |

## The ten largest uncovered areas of `src/libs/store/`

The files with the most statements the specs never execute, and the
functions of these files that are never called.

| File | Uncovered statements | Statements | Functions | Lines |
| --- | --- | --- | --- | --- |
| `src/libs/store/impl/dataspace-connector/DataspaceConnectorStore.ts` | 542 | 147/689 (21.3%) | 20/82 (24.4%) | 145/680 (21.3%) |
| `src/libs/store/impl/federated-catalogue/FederatedCatalogueStore.ts` | 162 | 303/465 (65.2%) | 39/63 (61.9%) | 289/441 (65.5%) |
| `src/libs/store/comunica/SparqlQueryEngineComunica.ts` | 139 | 0/139 (0.0%) | 0/38 (0.0%) | 0/131 (0.0%) |
| `src/libs/store/impl/federated-catalogue/FederatedCatalogueAPIWrapper.ts` | 84 | 35/119 (29.4%) | 6/13 (46.2%) | 35/119 (29.4%) |
| `src/libs/store/search/FederatedCatalogueSearchProvider.ts` | 76 | 0/76 (0.0%) | 0/17 (0.0%) | 0/74 (0.0%) |
| `src/libs/store/search/SolidIndexingSearchProvider.ts` | 55 | 170/225 (75.6%) | 32/47 (68.1%) | 163/215 (75.8%) |
| `src/libs/store/impl/ldp/LdpStore.ts` | 49 | 280/329 (85.1%) | 55/65 (84.6%) | 262/299 (87.6%) |
| `src/libs/store/auth/LocalKeycloakAuthManager.ts` | 47 | 19/66 (28.8%) | 4/16 (25.0%) | 18/65 (27.7%) |
| `src/libs/store/impl/ldp/custom-getter.ts` | 45 | 190/235 (80.9%) | 34/41 (82.9%) | 174/204 (85.3%) |
| `src/libs/store/comunica/SparqlQueryFactory.ts` | 41 | 0/41 (0.0%) | 0/40 (0.0%) | 0/41 (0.0%) |

### `src/libs/store/impl/dataspace-connector/DataspaceConnectorStore.ts`

Never called: `(anonymous_1)` (line 87), `(anonymous_6)` (line 156), `(anonymous_7)` (line 167), `(anonymous_9)` (line 241), `(anonymous_10)` (line 364), `(anonymous_11)` (line 379), `(anonymous_12)` (line 392), `(anonymous_13)` (line 453), `(anonymous_15)` (line 484), `(anonymous_17)` (line 538), `(anonymous_19)` (line 562), `(anonymous_20)` (line 574), `(anonymous_21)` (line 626), `(anonymous_22)` (line 683), `(anonymous_23)` (line 707), `(anonymous_24)` (line 732), `(anonymous_25)` (line 755), `(anonymous_26)` (line 768), `(anonymous_27)` (line 778), `(anonymous_28)` (line 821), `(anonymous_29)` (line 863), `(anonymous_30)` (line 902), `(anonymous_31)` (line 957), `(anonymous_32)` (line 1045), `(anonymous_33)` (line 1057), `(anonymous_34)` (line 1085), `(anonymous_35)` (line 1136), `(anonymous_36)` (line 1170), `(anonymous_37)` (line 1198), `(anonymous_38)` (line 1203), `(anonymous_39)` (line 1205), `(anonymous_40)` (line 1236), `(anonymous_42)` (line 1406), `(anonymous_43)` (line 1443), `(anonymous_44)` (line 1473), `(anonymous_45)` (line 1477), `(anonymous_52)` (line 1731), `(anonymous_53)` (line 1738), `(anonymous_54)` (line 1776), `(anonymous_55)` (line 1846), `(anonymous_56)` (line 1860), `(anonymous_57)` (line 1932), `(anonymous_58)` (line 1953), `(anonymous_59)` (line 2043), `(anonymous_60)` (line 2050), `(anonymous_61)` (line 2090), `(anonymous_62)` (line 2148), `(anonymous_63)` (line 2201), `(anonymous_64)` (line 2237), `(anonymous_65)` (line 2246), `(anonymous_66)` (line 2289), `(anonymous_67)` (line 2349), `(anonymous_68)` (line 2407), `(anonymous_70)` (line 2472), `(anonymous_71)` (line 2481), `(anonymous_72)` (line 2490), `(anonymous_73)` (line 2498), `(anonymous_74)` (line 2502), `(anonymous_75)` (line 2506), `(anonymous_78)` (line 2518), `(anonymous_79)` (line 2525), `(anonymous_80)` (line 2533).

### `src/libs/store/impl/federated-catalogue/FederatedCatalogueStore.ts`

Never called: `checkAuthElementReady` (line 62), `waitForAuthReady` (line 112), `(anonymous_4)` (line 122), `(anonymous_7)` (line 161), `(anonymous_8)` (line 214), `(anonymous_11)` (line 289), `(anonymous_12)` (line 336), `(anonymous_13)` (line 338), `(anonymous_33)` (line 820), `(anonymous_34)` (line 824), `(anonymous_35)` (line 828), `(anonymous_36)` (line 835), `(anonymous_38)` (line 852), `(anonymous_39)` (line 862), `(anonymous_40)` (line 865), `(anonymous_41)` (line 870), `(anonymous_42)` (line 873), `(anonymous_43)` (line 875), `(anonymous_47)` (line 942), `(anonymous_48)` (line 952), `(anonymous_54)` (line 1049), `(anonymous_57)` (line 1262), `(anonymous_58)` (line 1307), `(anonymous_59)` (line 1362).

### `src/libs/store/comunica/SparqlQueryEngineComunica.ts`

Never called: `(anonymous_0)` (line 19), `(anonymous_1)` (line 27), `(anonymous_2)` (line 28), `(anonymous_3)` (line 29), `(anonymous_4)` (line 30), `(anonymous_5)` (line 37), `(anonymous_6)` (line 46), `(anonymous_7)` (line 48), `(anonymous_8)` (line 58), `(anonymous_9)` (line 59), `(anonymous_10)` (line 64), `(anonymous_11)` (line 66), `(anonymous_12)` (line 76), `(anonymous_13)` (line 86), `(anonymous_14)` (line 95), `(anonymous_15)` (line 98), `(anonymous_16)` (line 103), `(anonymous_17)` (line 108), `(anonymous_18)` (line 119), `(anonymous_19)` (line 130), `(anonymous_20)` (line 131), `(anonymous_21)` (line 134), `(anonymous_22)` (line 139), `(anonymous_23)` (line 155), `(anonymous_24)` (line 180), `(anonymous_25)` (line 192), `(anonymous_26)` (line 205), `(anonymous_27)` (line 221), `(anonymous_28)` (line 233), `(anonymous_29)` (line 246), `(anonymous_30)` (line 263), `(anonymous_31)` (line 282), `(anonymous_32)` (line 296), `(anonymous_33)` (line 310), `(anonymous_34)` (line 322), `(anonymous_35)` (line 338), `(anonymous_36)` (line 345), `(anonymous_37)` (line 359).

### `src/libs/store/impl/federated-catalogue/FederatedCatalogueAPIWrapper.ts`

Never called: `(anonymous_1)` (line 100), `(anonymous_3)` (line 145), `(anonymous_5)` (line 195), `(anonymous_6)` (line 213), `(anonymous_7)` (line 280), `(anonymous_11)` (line 393), `(anonymous_12)` (line 420).

### `src/libs/store/search/FederatedCatalogueSearchProvider.ts`

Never called: `(anonymous_0)` (line 34), `(anonymous_1)` (line 48), `(anonymous_2)` (line 66), `(anonymous_3)` (line 86), `(anonymous_4)` (line 113), `(anonymous_5)` (line 145), `(anonymous_6)` (line 177), `(anonymous_7)` (line 207), `(anonymous_8)` (line 233), `(anonymous_9)` (line 261), `(anonymous_10)` (line 262), `(anonymous_11)` (line 277), `(anonymous_12)` (line 295), `(anonymous_13)` (line 329), `(anonymous_14)` (line 331), `(anonymous_15)` (line 350), `(anonymous_16)` (line 351).

### `src/libs/store/search/SolidIndexingSearchProvider.ts`

Never called: `(anonymous_12)` (line 190), `(anonymous_13)` (line 207), `(anonymous_16)` (line 241), `(anonymous_22)` (line 332), `(anonymous_23)` (line 338), `(anonymous_24)` (line 413), `(anonymous_27)` (line 430), `(anonymous_29)` (line 472), `(anonymous_40)` (line 742), `(anonymous_41)` (line 744), `(anonymous_42)` (line 783), `(anonymous_43)` (line 786), `(anonymous_44)` (line 794), `(anonymous_45)` (line 808), `(anonymous_46)` (line 812).

### `src/libs/store/impl/ldp/LdpStore.ts`

Never called: `(anonymous_3)` (line 219), `(anonymous_4)` (line 222), `(anonymous_5)` (line 229), `(anonymous_7)` (line 241), `(anonymous_8)` (line 252), `(anonymous_23)` (line 657), `(anonymous_46)` (line 1021), `(anonymous_49)` (line 1059), `(anonymous_55)` (line 1122), `(anonymous_62)` (line 1217).

### `src/libs/store/auth/LocalKeycloakAuthManager.ts`

Never called: `(anonymous_3)` (line 75), `(anonymous_4)` (line 83), `(anonymous_5)` (line 88), `(anonymous_7)` (line 157), `(anonymous_8)` (line 164), `(anonymous_9)` (line 180), `(anonymous_10)` (line 187), `(anonymous_11)` (line 194), `(anonymous_12)` (line 208), `(anonymous_13)` (line 210), `(anonymous_14)` (line 211), `(anonymous_15)` (line 212).

### `src/libs/store/impl/ldp/custom-getter.ts`

Never called: `(anonymous_9)` (line 398), `(anonymous_10)` (line 402), `(anonymous_14)` (line 444), `(anonymous_15)` (line 451), `(anonymous_31)` (line 629), `(anonymous_33)` (line 654), `(anonymous_37)` (line 676).

### `src/libs/store/comunica/SparqlQueryFactory.ts`

Never called: `(anonymous_0)` (line 2), `(anonymous_1)` (line 18), `(anonymous_2)` (line 36), `(anonymous_3)` (line 55), `(anonymous_4)` (line 73), `(anonymous_5)` (line 92), `(anonymous_6)` (line 125), `(anonymous_7)` (line 159), `(anonymous_8)` (line 197), `(anonymous_9)` (line 201), `(anonymous_10)` (line 204), `(anonymous_11)` (line 208), `(anonymous_12)` (line 211), `(anonymous_13)` (line 215), `(anonymous_14)` (line 219), `(anonymous_15)` (line 223), `(anonymous_16)` (line 227), `(anonymous_17)` (line 234), `(anonymous_18)` (line 236), `(anonymous_19)` (line 240), `(anonymous_20)` (line 247), `(anonymous_21)` (line 249), `(anonymous_22)` (line 253), `(anonymous_23)` (line 255), `(anonymous_24)` (line 260), `(anonymous_25)` (line 263), `(anonymous_26)` (line 264), `(anonymous_27)` (line 269), `(anonymous_28)` (line 272), `(anonymous_29)` (line 273), `(anonymous_30)` (line 278), `(anonymous_31)` (line 282), `(anonymous_32)` (line 287), `(anonymous_33)` (line 291), `(anonymous_34)` (line 300), `(anonymous_35)` (line 302), `(anonymous_36)` (line 304), `(anonymous_37)` (line 313), `(anonymous_38)` (line 315), `(anonymous_39)` (line 317).

