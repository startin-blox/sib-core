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

- 93 specs of `cypress/e2e/unit` and `cypress/e2e/e2e`.
- The unit specs import `src/` directly; the pages of the e2e specs load the
  `dist/` build of the same instrumented `src/`.
- Statements, functions and branches of every file of `src/`, in percent.
- Every run of the specs passed.

| Total | Files | Statements | Functions | Branches | Lines |
| --- | --- | --- | --- | --- | --- |
| `src/` | 152 | 4943/7615 (64.9%) | 1157/1687 (68.6%) | 2725/4718 (57.8%) | 4609/7025 (65.6%) |

## Result by folder

| Folder | Files | Statements | Functions | Branches | Lines |
| --- | --- | --- | --- | --- | --- |
| `src` | 7 | 187/400 (46.8%) | 39/89 (43.8%) | 75/219 (34.2%) | 177/375 (47.2%) |
| `src/components` | 13 | 518/1166 (44.4%) | 138/245 (56.3%) | 309/794 (38.9%) | 483/1067 (45.3%) |
| `src/libs` | 12 | 455/672 (67.7%) | 99/137 (72.3%) | 245/399 (61.4%) | 409/585 (69.9%) |
| `src/libs/provider-registry` | 1 | 5/16 (31.3%) | 2/10 (20.0%) | 1/4 (25.0%) | 5/16 (31.3%) |
| `src/libs/store` | 2 | 69/74 (93.2%) | 13/13 (100.0%) | 35/41 (85.4%) | 69/73 (94.5%) |
| `src/libs/store/auth` | 3 | 96/103 (93.2%) | 21/22 (95.5%) | 52/60 (86.7%) | 95/102 (93.1%) |
| `src/libs/store/cache` | 4 | 406/444 (91.4%) | 106/118 (89.8%) | 172/190 (90.5%) | 373/399 (93.5%) |
| `src/libs/store/comunica` | 2 | 0/180 (0.0%) | 0/78 (0.0%) | 0/44 (0.0%) | 0/172 (0.0%) |
| `src/libs/store/contexts` | 1 | 33/39 (84.6%) | 10/13 (76.9%) | 6/12 (50.0%) | 29/34 (85.3%) |
| `src/libs/store/impl/dataspace-connector` | 3 | 152/715 (21.3%) | 20/86 (23.3%) | 105/483 (21.7%) | 150/704 (21.3%) |
| `src/libs/store/impl/federated-catalogue` | 4 | 356/611 (58.3%) | 50/82 (61.0%) | 204/419 (48.7%) | 341/583 (58.5%) |
| `src/libs/store/impl/federated-catalogue-dcp` | 4 | 214/244 (87.7%) | 39/50 (78.0%) | 184/239 (77.0%) | 195/215 (90.7%) |
| `src/libs/store/impl/ldp` | 4 | 577/601 (96.0%) | 110/115 (95.7%) | 393/450 (87.3%) | 517/537 (96.3%) |
| `src/libs/store/platform` | 1 | 23/29 (79.3%) | 18/24 (75.0%) | 9/15 (60.0%) | 22/28 (78.6%) |
| `src/libs/store/search` | 3 | 296/302 (98.0%) | 61/64 (95.3%) | 119/125 (95.2%) | 284/290 (97.9%) |
| `src/libs/store/semantizer` | 6 | 78/91 (85.7%) | 21/27 (77.8%) | 10/20 (50.0%) | 76/87 (87.4%) |
| `src/libs/store/shared` | 3 | 48/52 (92.3%) | 14/14 (100.0%) | 30/38 (78.9%) | 42/44 (95.5%) |
| `src/libs/store/shared/options` | 2 | 27/29 (93.1%) | 7/8 (87.5%) | 20/29 (69.0%) | 25/27 (92.6%) |
| `src/mixins` | 19 | 718/887 (80.9%) | 152/181 (84.0%) | 443/598 (74.1%) | 676/806 (83.9%) |
| `src/new-widgets` | 3 | 88/90 (97.8%) | 19/21 (90.5%) | 35/36 (97.2%) | 79/81 (97.5%) |
| `src/new-widgets/attributeMixins` | 9 | 19/21 (90.5%) | 10/12 (83.3%) | 3/4 (75.0%) | 19/21 (90.5%) |
| `src/new-widgets/callbackMixins` | 4 | 86/114 (75.4%) | 28/34 (82.4%) | 22/40 (55.0%) | 84/108 (77.8%) |
| `src/new-widgets/templateAdditionMixins` | 4 | 29/29 (100.0%) | 8/8 (100.0%) | 9/12 (75.0%) | 26/26 (100.0%) |
| `src/new-widgets/templates` | 6 | 47/47 (100.0%) | 42/42 (100.0%) | 57/71 (80.3%) | 47/47 (100.0%) |
| `src/new-widgets/templatesDependencies` | 23 | 357/448 (79.7%) | 117/135 (86.7%) | 171/253 (67.6%) | 333/408 (81.6%) |
| `src/new-widgets/valueTransformationMixins` | 7 | 56/63 (88.9%) | 13/13 (100.0%) | 15/30 (50.0%) | 50/54 (92.6%) |
| `src/widgets` | 2 | 3/148 (2.0%) | 0/46 (0.0%) | 1/93 (1.1%) | 3/136 (2.2%) |

## The ten largest uncovered areas of `src/libs/store/`

The files with the most statements the specs never execute, and the
functions of these files that are never called.

| File | Uncovered statements | Statements | Functions | Lines |
| --- | --- | --- | --- | --- |
| `src/libs/store/impl/dataspace-connector/DataspaceConnectorStore.ts` | 557 | 152/709 (21.4%) | 20/85 (23.5%) | 150/698 (21.5%) |
| `src/libs/store/impl/federated-catalogue/FederatedCatalogueStore.ts` | 171 | 320/491 (65.2%) | 43/68 (63.2%) | 305/463 (65.9%) |
| `src/libs/store/comunica/SparqlQueryEngineComunica.ts` | 139 | 0/139 (0.0%) | 0/38 (0.0%) | 0/131 (0.0%) |
| `src/libs/store/impl/federated-catalogue/FederatedCatalogueAPIWrapper.ts` | 84 | 35/119 (29.4%) | 6/13 (46.2%) | 35/119 (29.4%) |
| `src/libs/store/comunica/SparqlQueryFactory.ts` | 41 | 0/41 (0.0%) | 0/40 (0.0%) | 0/41 (0.0%) |
| `src/libs/store/cache/IndexedDb.ts` | 35 | 272/307 (88.6%) | 77/89 (86.5%) | 244/268 (91.0%) |
| `src/libs/store/impl/federated-catalogue-dcp/FederatedCatalogueDcpStore.ts` | 29 | 182/211 (86.3%) | 35/46 (76.1%) | 164/184 (89.1%) |
| `src/libs/store/impl/ldp/custom-getter.ts` | 12 | 225/237 (94.9%) | 39/41 (95.1%) | 195/205 (95.1%) |
| `src/libs/store/impl/ldp/LdpStore.ts` | 11 | 342/353 (96.9%) | 67/69 (97.1%) | 312/321 (97.2%) |
| `src/libs/store/semantizer/index-loader.ts` | 9 | 27/36 (75.0%) | 8/11 (72.7%) | 27/35 (77.1%) |

### `src/libs/store/impl/dataspace-connector/DataspaceConnectorStore.ts`

Never called: `(anonymous_1)` (line 92), `(anonymous_3)` (line 125), `(anonymous_6)` (line 161), `(anonymous_7)` (line 172), `(anonymous_9)` (line 195), `(anonymous_12)` (line 266), `(anonymous_13)` (line 389), `(anonymous_14)` (line 404), `(anonymous_15)` (line 417), `(anonymous_16)` (line 478), `(anonymous_17)` (line 487), `(anonymous_18)` (line 509), `(anonymous_19)` (line 529), `(anonymous_20)` (line 563), `(anonymous_21)` (line 576), `(anonymous_22)` (line 587), `(anonymous_23)` (line 599), `(anonymous_24)` (line 651), `(anonymous_25)` (line 708), `(anonymous_26)` (line 732), `(anonymous_27)` (line 757), `(anonymous_28)` (line 780), `(anonymous_29)` (line 793), `(anonymous_30)` (line 803), `(anonymous_31)` (line 846), `(anonymous_32)` (line 888), `(anonymous_33)` (line 927), `(anonymous_34)` (line 982), `(anonymous_35)` (line 1070), `(anonymous_36)` (line 1082), `(anonymous_37)` (line 1110), `(anonymous_38)` (line 1161), `(anonymous_39)` (line 1195), `(anonymous_40)` (line 1223), `(anonymous_41)` (line 1228), `(anonymous_42)` (line 1230), `(anonymous_43)` (line 1261), `(anonymous_45)` (line 1431), `(anonymous_46)` (line 1468), `(anonymous_47)` (line 1498), `(anonymous_48)` (line 1502), `(anonymous_55)` (line 1756), `(anonymous_56)` (line 1763), `(anonymous_57)` (line 1801), `(anonymous_58)` (line 1873), `(anonymous_59)` (line 1887), `(anonymous_60)` (line 1959), `(anonymous_61)` (line 1980), `(anonymous_62)` (line 2071), `(anonymous_63)` (line 2078), `(anonymous_64)` (line 2118), `(anonymous_65)` (line 2178), `(anonymous_67)` (line 2270), `(anonymous_68)` (line 2279), `(anonymous_69)` (line 2322), `(anonymous_70)` (line 2384), `(anonymous_71)` (line 2444), `(anonymous_73)` (line 2510), `(anonymous_74)` (line 2519), `(anonymous_75)` (line 2528), `(anonymous_76)` (line 2536), `(anonymous_77)` (line 2540), `(anonymous_81)` (line 2557), `(anonymous_82)` (line 2564), `(anonymous_83)` (line 2572).

### `src/libs/store/impl/federated-catalogue/FederatedCatalogueStore.ts`

Never called: `checkAuthElementReady` (line 66), `waitForAuthReady` (line 116), `(anonymous_4)` (line 126), `(anonymous_7)` (line 168), `(anonymous_11)` (line 296), `(anonymous_12)` (line 343), `(anonymous_13)` (line 345), `(anonymous_21)` (line 487), `(anonymous_35)` (line 848), `(anonymous_36)` (line 850), `(anonymous_37)` (line 860), `(anonymous_38)` (line 864), `(anonymous_39)` (line 868), `(anonymous_40)` (line 875), `(anonymous_43)` (line 903), `(anonymous_44)` (line 906), `(anonymous_45)` (line 911), `(anonymous_46)` (line 914), `(anonymous_47)` (line 916), `(anonymous_52)` (line 992), `(anonymous_53)` (line 1002), `(anonymous_59)` (line 1099), `(anonymous_62)` (line 1312), `(anonymous_63)` (line 1357), `(anonymous_64)` (line 1412).

### `src/libs/store/comunica/SparqlQueryEngineComunica.ts`

Never called: `(anonymous_0)` (line 19), `(anonymous_1)` (line 27), `(anonymous_2)` (line 28), `(anonymous_3)` (line 29), `(anonymous_4)` (line 30), `(anonymous_5)` (line 37), `(anonymous_6)` (line 46), `(anonymous_7)` (line 48), `(anonymous_8)` (line 58), `(anonymous_9)` (line 59), `(anonymous_10)` (line 64), `(anonymous_11)` (line 66), `(anonymous_12)` (line 76), `(anonymous_13)` (line 86), `(anonymous_14)` (line 95), `(anonymous_15)` (line 98), `(anonymous_16)` (line 103), `(anonymous_17)` (line 108), `(anonymous_18)` (line 119), `(anonymous_19)` (line 130), `(anonymous_20)` (line 131), `(anonymous_21)` (line 134), `(anonymous_22)` (line 139), `(anonymous_23)` (line 155), `(anonymous_24)` (line 180), `(anonymous_25)` (line 192), `(anonymous_26)` (line 205), `(anonymous_27)` (line 221), `(anonymous_28)` (line 233), `(anonymous_29)` (line 246), `(anonymous_30)` (line 263), `(anonymous_31)` (line 282), `(anonymous_32)` (line 296), `(anonymous_33)` (line 310), `(anonymous_34)` (line 322), `(anonymous_35)` (line 338), `(anonymous_36)` (line 345), `(anonymous_37)` (line 359).

### `src/libs/store/impl/federated-catalogue/FederatedCatalogueAPIWrapper.ts`

Never called: `(anonymous_1)` (line 100), `(anonymous_3)` (line 145), `(anonymous_5)` (line 195), `(anonymous_6)` (line 213), `(anonymous_7)` (line 280), `(anonymous_11)` (line 393), `(anonymous_12)` (line 420).

### `src/libs/store/comunica/SparqlQueryFactory.ts`

Never called: `(anonymous_0)` (line 2), `(anonymous_1)` (line 18), `(anonymous_2)` (line 36), `(anonymous_3)` (line 55), `(anonymous_4)` (line 73), `(anonymous_5)` (line 92), `(anonymous_6)` (line 125), `(anonymous_7)` (line 159), `(anonymous_8)` (line 197), `(anonymous_9)` (line 201), `(anonymous_10)` (line 204), `(anonymous_11)` (line 208), `(anonymous_12)` (line 211), `(anonymous_13)` (line 215), `(anonymous_14)` (line 219), `(anonymous_15)` (line 223), `(anonymous_16)` (line 227), `(anonymous_17)` (line 234), `(anonymous_18)` (line 236), `(anonymous_19)` (line 240), `(anonymous_20)` (line 247), `(anonymous_21)` (line 249), `(anonymous_22)` (line 253), `(anonymous_23)` (line 255), `(anonymous_24)` (line 260), `(anonymous_25)` (line 263), `(anonymous_26)` (line 264), `(anonymous_27)` (line 269), `(anonymous_28)` (line 272), `(anonymous_29)` (line 273), `(anonymous_30)` (line 278), `(anonymous_31)` (line 282), `(anonymous_32)` (line 287), `(anonymous_33)` (line 291), `(anonymous_34)` (line 300), `(anonymous_35)` (line 302), `(anonymous_36)` (line 304), `(anonymous_37)` (line 313), `(anonymous_38)` (line 315), `(anonymous_39)` (line 317).

### `src/libs/store/cache/IndexedDb.ts`

Never called: `(anonymous_17)` (line 247), `(anonymous_26)` (line 332), `(anonymous_33)` (line 401), `(anonymous_45)` (line 488), `(anonymous_63)` (line 652), `(anonymous_69)` (line 682), `(anonymous_72)` (line 704), `(anonymous_73)` (line 709), `(anonymous_77)` (line 739), `(anonymous_84)` (line 783), `(anonymous_85)` (line 784), `(anonymous_88)` (line 827).

### `src/libs/store/impl/federated-catalogue-dcp/FederatedCatalogueDcpStore.ts`

Never called: `(anonymous_9)` (line 159), `(anonymous_22)` (line 349), `(anonymous_28)` (line 474), `(anonymous_33)` (line 501), `(anonymous_34)` (line 512), `(anonymous_35)` (line 524), `(anonymous_36)` (line 527), `(anonymous_37)` (line 532), `(anonymous_38)` (line 535), `(anonymous_39)` (line 537), `(anonymous_43)` (line 576).

### `src/libs/store/impl/ldp/custom-getter.ts`

Never called: `(anonymous_9)` (line 399), `(anonymous_10)` (line 403).

### `src/libs/store/impl/ldp/LdpStore.ts`

Never called: `(anonymous_3)` (line 224), `(anonymous_4)` (line 227).

### `src/libs/store/semantizer/index-loader.ts`

Never called: `(anonymous_1)` (line 35), `(anonymous_3)` (line 54), `(anonymous_10)` (line 102).

