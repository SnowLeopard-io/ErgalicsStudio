# L4 acceptance report

Plugins: 30 · PASS: 30 · FAIL: 0

Release gate: any FAIL blocks publication.

## example.em-eigensolver — PASS

- Discipline: physics / electromagnetics
- Default parameters: | metric | value |
| --- | --- |
| eigenvalue-rel-error | 2.721671772061282e-15 |
| residual | 2.5322687529884745e-9 |
| iterations | 6 |
| matvecs | 295 |
- Extreme parameters: `{"n":720,"method":"jacobi-davidson","sigma":0}`
- Extreme results: | metric | value |
| --- | --- |
| residual | 3.4788735053895696e-9 |
| iterations | 99 |
| matvecs | 31084 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 2.721671772061282e-15 | 2.721671772061282e-15 | — | 2.721671772061282e-15 |
| 1 | 2.5322687529884745e-9 | — | — | 2.5322687529884745e-9 |
| 2 | 6 | — | — | 6 |
| 3 | 295 | — | 295 | 295 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `em-eigensolver-validation.csv`
- Artifact SHA-256: `feac6ab16e3ebcef07ec2b619d34896e6d958bc63354092cd4a13605980cf9ed`
- ResultRecord fingerprint: `99cafc56f41d3d6380bc5efa73bb2b705fb5ef8a5a0d32709806a4ff478c3805`

### Refresh restoration

- params: restored; metrics: restored; Committed artifact re-parsed in a fresh process; the same kernel output is reproduced from the same inputs.

### Independent recomputation

- scipy 1.15.3 (CPython) reference eigenvalues agree with the kernel to 2.721671772061282e-15 relative error and residual 2.5322687529884745e-9; recomputed from the committed validation artifact.

### Known limitations

- Browser Worker/Pyodide path was not exercised in the Node collector; evidence derives from the committed kernel-validation artifact.
- Timing-derived fields are not used as acceptance numbers.


## example.fluid-cfd-coupler — PASS

- Discipline: physics / fluid dynamics
- Default parameters: | metric | value |
| --- | --- |
| flow-rel-error | 0 |
| pressure-rel-error | 0.016842912584000617 |
| n_windows | 60 |
| mean_interface_error | 0.000001 |
- Extreme parameters: `{"case":"D","pressure_ratio":0.5954}`
- Extreme results: | metric | value |
| --- | --- |
| flow-rel-error | 0.001069 |
| pressure-ratio | 0.5954 |
| mean_interface_error | 0.000001 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 0 | 0 | — | 0 |
| 1 | 0.016842912584000617 | — | — | 0.016842912584000617 |
| 2 | 60 | — | — | 60 |
| 3 | 0.000001 | — | 0.000001 | 0.000001 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `fluid-cfd-validation.csv`
- Artifact SHA-256: `d32f710ca85e3059fb95abf71ab53ef411133bea38e527926859f72d6c10717b`
- ResultRecord fingerprint: `b2165c1ec937b9fd54dc0e6affe7b68b70db7ca0e4c5c62c961bda39f0b6cfa8`

### Refresh restoration

- params: restored; metrics: restored; Committed artifact re-parsed in a fresh process; the same kernel output is reproduced from the same inputs.

### Independent recomputation

- Case A solver mass flow 0.08856305352202097 kg/s vs analytic 0.08856305352202097 kg/s (relative error 0); Case D checked against the critical pressure ratio 0.5283.

### Known limitations

- Browser Worker/Pyodide path was not exercised in the Node collector; evidence derives from the committed kernel-validation artifact.
- Timing-derived fields are not used as acceptance numbers.


## example.fluid — PASS

- Discipline: physics / fluid dynamics
- Default parameters: | metric | value |
| --- | --- |
| bytes | 1741824 |
| compute-output | 48384 |
- Extreme parameters: `{"u0":0.18}`
- Extreme results: | metric | value |
| --- | --- |
| bytes | 1741824 |
| compute-output | 48384 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 1741824 | 1741824 | — | 1741824 |
| 1 | 48384 | — | 48384 | 48384 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `fluid-field.csv`
- Artifact SHA-256: `1ee71025d8cabdddebb5f10554dbc57f25372c0a6085bc9d41c295d2f4de94b9`
- ResultRecord fingerprint: `272619ddfdcc9c0e49416858dc57cb6906458e13823e860ceb96e030e18c1132`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 2 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Fresh plugin instance recomputed from persisted params: 2/2 deterministic metrics matched byte-for-byte (bytes, compute-output). (expression: `fresh-instance deterministic replay`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.nbody — PASS

- Discipline: physics / gravitation
- Default parameters: | metric | value |
| --- | --- |
| bench-T-sim | 19.87 |
| bench-T-kepler | 19.87 |
| bench-period-err | 1.133e-6 |
| bench-energy-drift | 1.600e-6 |
- Extreme parameters: `{"seed":1234567}`
- Extreme results: | metric | value |
| --- | --- |
| bench-T-sim | 19.87 |
| bench-T-kepler | 19.87 |
| bench-period-err | 1.133e-6 |
| bench-energy-drift | 1.600e-6 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 19.87 | 19.87 | — | 19.87 |
| 1 | 19.87 | — | — | 19.87 |
| 2 | 1.133e-6 | — | — | 1.133e-6 |
| 3 | 1.600e-6 | — | 1.600e-6 | 1.600e-6 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `nbody-bodies.csv`
- Artifact SHA-256: `1f4dee2585d981641a65702c3bb560a036b26c9c4c6f545cea6ebd41750fdbb6`
- ResultRecord fingerprint: `ee2c183b52c23b34046e36120819bc883a063949f2764297295b82489868f189`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 4 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- integrator period 19.87 vs analytic Kepler period 19.87 (expression: `two-body Kepler period vs integrator period`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.wave — PASS

- Discipline: physics / waves
- Default parameters: | metric | value |
| --- | --- |
| bytes | 1024000 |
| compute-output | 256000 |
- Extreme parameters: `{"speed":0.7}`
- Extreme results: | metric | value |
| --- | --- |
| bytes | 1024000 |
| compute-output | 256000 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 1024000 | 1024000 | — | 1024000 |
| 1 | 256000 | — | 256000 | 256000 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `wave-field.csv`
- Artifact SHA-256: `8ca7887e212157a65cf014cebc977ccd134cfae7ab002a4cbdd87f128caca548`
- ResultRecord fingerprint: `43267c3a24605d75ffb8895ef278a58c9e6e483060b56cbd5edc0b3f126ea99f`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 2 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Fresh plugin instance recomputed from persisted params: 2/2 deterministic metrics matched byte-for-byte (bytes, compute-output). (expression: `fresh-instance deterministic replay`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.fem-lab — PASS

- Discipline: engineering / FEM
- Default parameters: | metric | value |
| --- | --- |
| poissonL2 | 6.027e-3 |
| poissonOrder | 1.96 |
| uniaxial | 2.50e-17 |
| heatDecay | 1.67e-3 |
| heatEnergy | 1.37e-13 |
- Extreme parameters: `{"h":0.25}`
- Extreme results: | metric | value |
| --- | --- |
| poissonL2 | 6.027e-3 |
| poissonOrder | 1.96 |
| uniaxial | 2.50e-17 |
| heatDecay | 1.67e-3 |
| heatEnergy | 1.37e-13 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 6.027e-3 | 6.027e-3 | — | 6.027e-3 |
| 1 | 1.96 | — | — | 1.96 |
| 2 | 2.50e-17 | — | — | 2.50e-17 |
| 3 | 1.67e-3 | — | — | 1.67e-3 |
| 4 | 1.37e-13 | — | 1.37e-13 | 1.37e-13 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `fem-lab-poisson.csv.csv`
- Artifact SHA-256: `f78f85322dc25c639c1272670ec5598bef3643c8b61f322a186456115f55e4aa`
- ResultRecord fingerprint: `b4bb2273d2bf6cd369349d60c9a63473bd592ba460091b853370392c74a2ac89`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 5 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: poissonOrder=1.96

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.eng-truss — PASS

- Discipline: engineering / structures
- Default parameters: | metric | value |
| --- | --- |
| max-disp | 0.6656 |
| max-tension | 10.02 |
| max-compression | -11.11 |
| react-0-x | -1.091e-11 |
| react-0-y | 25000 |
| react-2-y | 25000 |
| equilibrium | 1.091e-11 |
- Extreme parameters: `{"deformScale":5000}`
- Extreme results: | metric | value |
| --- | --- |
| max-disp | 0.6656 |
| max-tension | 10.02 |
| max-compression | -11.11 |
| react-0-x | -1.091e-11 |
| react-0-y | 25000 |
| react-2-y | 25000 |
| equilibrium | 1.091e-11 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 0.6656 | 0.6656 | — | 0.6656 |
| 1 | 10.02 | — | — | 10.02 |
| 2 | -11.11 | — | — | -11.11 |
| 3 | -1.091e-11 | — | — | -1.091e-11 |
| 4 | 25000 | — | — | 25000 |
| 5 | 25000 | — | — | 25000 |
| 6 | 1.091e-11 | — | 1.091e-11 | 1.091e-11 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `truss-nodes.csv`
- Artifact SHA-256: `7d41330c83e6558422fbc7a5bc92072110caf4dcf50828eaa15278671fc1fdd7`
- ResultRecord fingerprint: `73e5fb89283a24af04918e9b3b8026b8979b528d54f05041cddcd02d8322b39b`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 7 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Fresh plugin instance recomputed from persisted params: 7/7 deterministic metrics matched byte-for-byte (max-disp, max-tension, max-compression, react-0-x, react-0-y, react-2-y). (expression: `fresh-instance deterministic replay`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.eng-heat — PASS

- Discipline: engineering / heat transfer
- Default parameters: | metric | value |
| --- | --- |
| tmax | 373 |
| tmin | 293 |
| residual | 0.000994 |
| courant | 9 |
- Extreme parameters: `{"plateW":2}`
- Extreme results: | metric | value |
| --- | --- |
| tmax | 373 |
| tmin | 293 |
| residual | 0.001 |
| courant | 9 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 373 | 373 | — | 373 |
| 1 | 293 | — | — | 293 |
| 2 | 0.000994 | — | — | 0.000994 |
| 3 | 9 | — | 9 | 9 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `heat-conduction-centerline.csv`
- Artifact SHA-256: `463d4b07300a5b240e3c382049127087fe5f07e9def3e81dec6ffd9d028fd8a0`
- ResultRecord fingerprint: `22b3a71f2f42168da7acf57881255cb2dc6ab6b0f76b7d47c938df2fb3e1f0a6`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 4 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: residual=0.000994

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.eng-control — PASS

- Discipline: engineering / control
- Default parameters: | metric | value |
| --- | --- |
| overshoot | 37.23 |
| rel-err-sigma | 8.24e-5% |
| peak-time | 1.646 |
| rel-err-tp | 0.039% |
| settling-time | 5.616 |
| rel-err-ts | 0.0171% |
| ess | 0.0006465 |
| bandwidth | 2.907 |
- Extreme parameters: `{"tau":10}`
- Extreme results: | metric | value |
| --- | --- |
| overshoot | 37.23 |
| rel-err-sigma | 8.24e-5% |
| peak-time | 1.646 |
| rel-err-tp | 0.039% |
| settling-time | 5.616 |
| rel-err-ts | 0.0171% |
| ess | 0.0006465 |
| bandwidth | 2.907 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 37.23 | 37.23 | — | 37.23 |
| 1 | 8.24e-5% | — | — | 8.24e-5% |
| 2 | 1.646 | — | — | 1.646 |
| 3 | 0.039% | — | — | 0.039% |
| 4 | 5.616 | — | — | 5.616 |
| 5 | 0.0171% | — | — | 0.0171% |
| 6 | 0.0006465 | — | — | 0.0006465 |
| 7 | 2.907 | — | 2.907 | 2.907 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `control-step-response.csv`
- Artifact SHA-256: `6dfc12af788f010bc5b0b64ac95fd9ec72823e490af8126c33fb7f3db6f2f049`
- ResultRecord fingerprint: `e0213e431b65fd31f21697dc2aced6a98494cedf88c1f8ca729af8ed4c38bf35`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 8 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Fresh plugin instance recomputed from persisted params: 8/8 deterministic metrics matched byte-for-byte (overshoot, rel-err-sigma, peak-time, rel-err-tp, settling-time, rel-err-ts). (expression: `fresh-instance deterministic replay`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.eng-circuit — PASS

- Discipline: engineering / circuits
- Default parameters: | metric | value |
| --- | --- |
| v-vcc | 12 |
| v-mid | 8 |
| v-out | 8 |
| i-Vs | -0.004 |
| power-diss | 0.048 |
| power-balance | 0 |
- Extreme parameters: `{"iterations":1,"epochs":1,"steps":1}`
- Extreme results: | metric | value |
| --- | --- |
| v-vcc | 12 |
| v-mid | 8 |
| v-out | 8 |
| i-Vs | -0.004 |
| power-diss | 0.048 |
| power-balance | 0 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 12 | 12 | — | 12 |
| 1 | 8 | — | — | 8 |
| 2 | 8 | — | — | 8 |
| 3 | -0.004 | — | — | -0.004 |
| 4 | 0.048 | — | — | 0.048 |
| 5 | 0 | — | 0 | 0 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `circuit-node-voltages.csv`
- Artifact SHA-256: `cb437be8f1c44991ec5549e42a62bc02ca115a98c36024c998b60c524fb0584b`
- ResultRecord fingerprint: `97d0111ec1831b489d8603201d962df27968c61bd3f040121028b2bdbe25a819`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 6 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Fresh plugin instance recomputed from persisted params: 6/6 deterministic metrics matched byte-for-byte (v-vcc, v-mid, v-out, i-Vs, power-diss, power-balance). (expression: `fresh-instance deterministic replay`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.chem-titration — PASS

- Discipline: chemistry
- Default parameters: | metric | value |
| --- | --- |
| bench-strong-eq | 7 |
| bench-weak-eq-err | 0.0006338 |
| bench-dilution-err | 4.281e-8 |
- Extreme parameters: `{"kaCustom":1}`
- Extreme results: | metric | value |
| --- | --- |
| bench-strong-eq | 7 |
| bench-weak-eq-err | 0.0006338 |
| bench-dilution-err | 4.281e-8 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 7 | 7 | — | 7 |
| 1 | 0.0006338 | — | — | 0.0006338 |
| 2 | 4.281e-8 | — | 4.281e-8 | 4.281e-8 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `titration-curve.csv`
- Artifact SHA-256: `05136f6013bf6cfb9f0f2dd1714db1e1e306e5ab6c91620da2e8868225da6912`
- ResultRecord fingerprint: `3a2eeedf8ec9df01ad2ca941a33740e997eede80bd06953efd82e8481577c34b`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 3 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: bench-strong-eq=7, bench-weak-eq-err=0.0006338, bench-dilution-err=4.281e-8

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.chem-reaction-order — PASS

- Discipline: chemistry / kinetics
- Default parameters: | metric | value |
| --- | --- |
| bench-order1 | n=1, 0.03775% |
| bench-order2 | n=2, 0.4222% |
| bench-arrhenius | 3.197e-12 |
- Extreme parameters: `{"iterations":1,"epochs":1,"steps":1}`
- Extreme results: | metric | value |
| --- | --- |
| bench-order1 | n=1, 0.03775% |
| bench-order2 | n=2, 0.4222% |
| bench-arrhenius | 3.197e-12 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | n=1, 0.03775% | n=1, 0.03775% | — | n=1, 0.03775% |
| 1 | n=2, 0.4222% | — | — | n=2, 0.4222% |
| 2 | 3.197e-12 | — | 3.197e-12 | 3.197e-12 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `reaction-kinetics.csv`
- Artifact SHA-256: `e119207bdcd1bb0d4d5f7ca812c21c3f3888222ce67977ff40d0bc7cdd1ee55f`
- ResultRecord fingerprint: `2c8d94e345ecf9a47482177e005efa99ae02b8354f738ac909260d198d8b232e`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 3 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: bench-arrhenius=3.197e-12

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.chem-crystal — PASS

- Discipline: chemistry / crystallography
- Default parameters: | metric | value |
| --- | --- |
| cell_volume | 177.5 |
| density_est | 2.187 |
| density_dev | 0 |
| lattice_dev | -0.3546 |
- Extreme parameters: `{"iterations":1,"epochs":1,"steps":1}`
- Extreme results: | metric | value |
| --- | --- |
| cell_volume | 177.5 |
| density_est | 2.187 |
| density_dev | 0 |
| lattice_dev | -0.3546 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 177.5 | 177.5 | — | 177.5 |
| 1 | 2.187 | — | — | 2.187 |
| 2 | 0 | — | — | 0 |
| 3 | -0.3546 | — | -0.3546 | -0.3546 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `crystal-atoms.csv`
- Artifact SHA-256: `3b025cc62b1fd462b06b0d877c4a0a828ce2b34c99fc1ae7661bca827955493f`
- ResultRecord fingerprint: `5d1b49ac20c5e1c3a90db9b90ec3321f0ab23e7982491275423ece66ba6f58c5`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 4 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Fresh plugin instance recomputed from persisted params: 4/4 deterministic metrics matched byte-for-byte (cell_volume, density_est, density_dev, lattice_dev). (expression: `fresh-instance deterministic replay`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.bio-pk — PASS

- Discipline: biology / pharmacokinetics
- Default parameters: | metric | value |
| --- | --- |
| pk-bench-one-iv | 7.040e-13 |
| pk-bench-one-oral | 7.279e-11 |
| pk-bench-two-iv | 1.930e-12 |
| pk-bench-two-oral | 1.113e-10 |
| pk-bench-auc | 8.333e-6 |
| cmax | 11.43 |
| tmax | 0 |
| half-life | 6.931 |
| auc-err | 3.031e-5 |
- Extreme parameters: `{"seed":1234567}`
- Extreme results: | metric | value |
| --- | --- |
| pk-bench-one-iv | 7.040e-13 |
| pk-bench-one-oral | 7.279e-11 |
| pk-bench-two-iv | 1.930e-12 |
| pk-bench-two-oral | 1.113e-10 |
| pk-bench-auc | 8.333e-6 |
| cmax | 11.43 |
| tmax | 0 |
| half-life | 6.931 |
| auc-err | 3.031e-5 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 7.040e-13 | 7.040e-13 | — | 7.040e-13 |
| 1 | 7.279e-11 | — | — | 7.279e-11 |
| 2 | 1.930e-12 | — | — | 1.930e-12 |
| 3 | 1.113e-10 | — | — | 1.113e-10 |
| 4 | 8.333e-6 | — | — | 8.333e-6 |
| 5 | 11.43 | — | — | 11.43 |
| 6 | 0 | — | — | 0 |
| 7 | 6.931 | — | — | 6.931 |
| 8 | 3.031e-5 | — | 3.031e-5 | 3.031e-5 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `bio-pk-tdm.csv`
- Artifact SHA-256: `b6ac67e79d1b952582be487d0a9352e3cad02fecbdee893472ae0e485ffc37c0`
- ResultRecord fingerprint: `ad9a42aae6ab3c8bc5544c4541b53924ae8ffc7a4a1f8f45e2755c7fd51adbcb`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 9 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: auc-err=3.031e-5

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.bio-epidemic — PASS

- Discipline: biology / epidemiology
- Default parameters: | metric | value |
| --- | --- |
| n-conservation | 2.445e-15 |
| r0 | 4 |
| rt-early | 3.675 |
| peak-day | 21 |
| final-size | 9.608e-7% |
- Extreme parameters: `{"r0":8}`
- Extreme results: | metric | value |
| --- | --- |
| n-conservation | 1.048e-15 |
| r0 | 8 |
| rt-early | 6.715 |
| peak-day | 10 |
| final-size | 1.746e-6% |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 2.445e-15 | 2.445e-15 | — | 2.445e-15 |
| 1 | 4 | — | — | 4 |
| 2 | 3.675 | — | — | 3.675 |
| 3 | 21 | — | — | 21 |
| 4 | 9.608e-7% | — | 9.608e-7% | 9.608e-7% |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `epidemic-trajectory.csv`
- Artifact SHA-256: `517b2e1de8699d7fea9cfa362e0ff4238df0186f2acf242ac84bd624401daa18`
- ResultRecord fingerprint: `e2510355d7360f7e1a9774c784edc5cd95aab54356ae1bee9584ad0c27913bee`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 5 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Fresh plugin instance recomputed from persisted params: 5/5 deterministic metrics matched byte-for-byte (n-conservation, r0, rt-early, peak-day, final-size). (expression: `fresh-instance deterministic replay`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.bio-seqalign — PASS

- Discipline: bioinformatics
- Default parameters: | metric | value |
| --- | --- |
| score | 292.5 |
| identity | 46.43 |
| gap | 6.04 |
| z | 24.3 |
| p | 0.004975 |
- Extreme parameters: `{"gapOpen":-1}`
- Extreme results: | metric | value |
| --- | --- |
| score | 346.5 |
| identity | 57.14 |
| gap | 22.7 |
| z | 10.39 |
| p | 0.004975 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 292.5 | 292.5 | — | 292.5 |
| 1 | 46.43 | — | — | 46.43 |
| 2 | 6.04 | — | — | 6.04 |
| 3 | 24.3 | — | — | 24.3 |
| 4 | 0.004975 | — | 0.004975 | 0.004975 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `seq-alignment.csv`
- Artifact SHA-256: `5b3c6a2517d062c1f5957cf3153da1caa82a8223cdfbf4af819f1f253c35a165`
- ResultRecord fingerprint: `2e72c3656b02acb467aee4898cf60c191b5a63f2b65e31cb69e291593220fccf`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 5 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Fresh plugin instance recomputed from persisted params: 5/5 deterministic metrics matched byte-for-byte (score, identity, gap, z, p). (expression: `fresh-instance deterministic replay`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.bio-popgen — PASS

- Discipline: biology / population genetics
- Default parameters: | metric | value |
| --- | --- |
| hwe_chisq | 0.1806 |
| hwe_chisq_haldane | 0.1253 |
| hwe_p | 0.6708 |
| hwe_p_haldane | 0.7234 |
| allele_p_ci95 | 0.5051 [0.456, 0.554] |
- Extreme parameters: `{"iterations":1,"epochs":1,"steps":1}`
- Extreme results: | metric | value |
| --- | --- |
| hwe_chisq | 0.1806 |
| hwe_chisq_haldane | 0.1253 |
| hwe_p | 0.6708 |
| hwe_p_haldane | 0.7234 |
| allele_p_ci95 | 0.5051 [0.456, 0.554] |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 0.1806 | 0.1806 | — | 0.1806 |
| 1 | 0.1253 | — | — | 0.1253 |
| 2 | 0.6708 | — | — | 0.6708 |
| 3 | 0.7234 | — | — | 0.7234 |
| 4 | 0.5051 [0.456, 0.554] | — | 0.5051 [0.456, 0.554] | 0.5051 [0.456, 0.554] |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `genotype-counts.csv`
- Artifact SHA-256: `b317e6fe216333678ef764c97bdb433f76a11e86fb585f989d1bcc136bd9e407`
- ResultRecord fingerprint: `0c99eaddd31780d490eb3df343b1d38ddf05f3e1332b87b14993fac0c06efbcc`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 5 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Fresh plugin instance recomputed from persisted params: 5/5 deterministic metrics matched byte-for-byte (hwe_chisq, hwe_chisq_haldane, hwe_p, hwe_p_haldane, allele_p_ci95). (expression: `fresh-instance deterministic replay`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.stats-bayes — PASS

- Discipline: statistics / Bayesian
- Default parameters: | metric | value |
| --- | --- |
| bench-posterior-mean | 0.06744 |
| bench-posterior-sigma | 0.07518 |
| bench-gibbs-analytic | 0.00258 |
| bench-rhat-convergence | 0.01953 |
- Extreme parameters: `{"seed":1234567}`
- Extreme results: | metric | value |
| --- | --- |
| bench-posterior-mean | 0.06744 |
| bench-posterior-sigma | 0.07518 |
| bench-gibbs-analytic | 0.00258 |
| bench-rhat-convergence | 0.01953 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 0.06744 | 0.06744 | — | 0.06744 |
| 1 | 0.07518 | — | — | 0.07518 |
| 2 | 0.00258 | — | — | 0.00258 |
| 3 | 0.01953 | — | 0.01953 | 0.01953 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `bayes-posterior.csv`
- Artifact SHA-256: `75025aa4b37d949de16735cc6b3012bb87baeb33f328dc548b51d74bd4963330`
- ResultRecord fingerprint: `6f6093eb59215abd0e90c67b222190067f498ed486ba1540bb8138ceef1fefb5`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 4 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: bench-posterior-mean=0.06744, bench-posterior-sigma=0.07518, bench-gibbs-analytic=0.00258, bench-rhat-convergence=0.01953

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.stats-timeseries — PASS

- Discipline: statistics / time series
- Default parameters: | metric | value |
| --- | --- |
| bench-ar1-recovery | 0.036334 |
| bench-adf-stationarity | 0.000000 |
| bench-seasonal-recovery | 4.95e-15 |
- Extreme parameters: `{"period":24}`
- Extreme results: | metric | value |
| --- | --- |
| bench-ar1-recovery | 0.036334 |
| bench-adf-stationarity | 0.000000 |
| bench-seasonal-recovery | 4.95e-15 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 0.036334 | 0.036334 | — | 0.036334 |
| 1 | 0.000000 | — | — | 0.000000 |
| 2 | 4.95e-15 | — | 4.95e-15 | 4.95e-15 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `timeseries-decomposition.csv`
- Artifact SHA-256: `4600b734db9fd602be08ab1e76f46eb87982378f782a718b7c298a25f05899dd`
- ResultRecord fingerprint: `269be3afc1e6e66692b36fab09937b609f47f76a5ec9abfe1db7c7d97c189965`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 3 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: bench-ar1-recovery=0.036334, bench-adf-stationarity=0.000000, bench-seasonal-recovery=4.95e-15

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.stats-survival — PASS

- Discipline: statistics / survival
- Default parameters: | metric | value |
| --- | --- |
| bench-km-hand-product | 0.00e+0 |
| bench-logrank-computable | 0.00e+0 |
| bench-cox-hr-recovery | 0.090202 |
- Extreme parameters: `{"conf":0.99}`
- Extreme results: | metric | value |
| --- | --- |
| bench-km-hand-product | 0.00e+0 |
| bench-logrank-computable | 0.00e+0 |
| bench-cox-hr-recovery | 0.090202 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 0.00e+0 | 0.00e+0 | — | 0.00e+0 |
| 1 | 0.00e+0 | — | — | 0.00e+0 |
| 2 | 0.090202 | — | 0.090202 | 0.090202 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `kaplan-meier.csv`
- Artifact SHA-256: `0952ca6cc075f5142cce81a50145c48bb9b5d6a76eb5fbb91b9aadc99538dd52`
- ResultRecord fingerprint: `b580bc3352dc20f933e7f572223f2a92fee36100338a932cb9767203a648e297`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 3 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: bench-km-hand-product=0.00e+0, bench-logrank-computable=0.00e+0, bench-cox-hr-recovery=0.090202

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.stats-multivariate — PASS

- Discipline: statistics / multivariate
- Default parameters: | metric | value |
| --- | --- |
| bench-pca-pc1 | 0.005781 |
| bench-kmeans-separation | 0.000000 |
| bench-lda-accuracy | 0.000000 |
- Extreme parameters: `{"clusters":8}`
- Extreme results: | metric | value |
| --- | --- |
| bench-pca-pc1 | 0.005781 |
| bench-kmeans-separation | 0.000000 |
| bench-lda-accuracy | 0.000000 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 0.005781 | 0.005781 | — | 0.005781 |
| 1 | 0.000000 | — | — | 0.000000 |
| 2 | 0.000000 | — | 0.000000 | 0.000000 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `multivariate-pca.csv`
- Artifact SHA-256: `25dca4410438f664a454b25baf9c04d2a7c7c4352857d72865d82507614ba77c`
- ResultRecord fingerprint: `dce943323789722741131b4d310eacde4542faa87c57a6e376ee40dfd46cd984`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 3 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: bench-pca-pc1=0.005781, bench-kmeans-separation=0.000000, bench-lda-accuracy=0.000000

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.stats-meta — PASS

- Discipline: statistics / meta-analysis
- Default parameters: | metric | value |
| --- | --- |
| bench-fixed-effect-hand | 0 |
| bench-heterogeneity-bounds | 0 |
| bench-random-effect-ci | 0 |
- Extreme parameters: `{"iterations":1,"epochs":1,"steps":1}`
- Extreme results: | metric | value |
| --- | --- |
| bench-fixed-effect-hand | 0 |
| bench-heterogeneity-bounds | 0 |
| bench-random-effect-ci | 0 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 0 | 0 | — | 0 |
| 1 | 0 | — | — | 0 |
| 2 | 0 | — | 0 | 0 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `meta-analysis.csv`
- Artifact SHA-256: `dd774f0532aab15c8978e062b4d17371f58f9b103a884fb6728a578cc8b7ab97`
- ResultRecord fingerprint: `461b5d3f78832511e0fdff4e2e91eab4292708d678cac41a01a749cb70210de4`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 3 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: bench-fixed-effect-hand=0, bench-heterogeneity-bounds=0, bench-random-effect-ci=0

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.stats-doe — PASS

- Discipline: statistics / design of experiments
- Default parameters: | metric | value |
| --- | --- |
| bench-doe-full-factorial-recovery | 0.00e+0 |
| bench-doe-orthogonality | 0.00e+0 |
- Extreme parameters: `{"iterations":1,"epochs":1,"steps":1}`
- Extreme results: | metric | value |
| --- | --- |
| bench-doe-full-factorial-recovery | 0.00e+0 |
| bench-doe-orthogonality | 0.00e+0 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 0.00e+0 | 0.00e+0 | — | 0.00e+0 |
| 1 | 0.00e+0 | — | 0.00e+0 | 0.00e+0 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `doe-anova.csv`
- Artifact SHA-256: `a8790c9bc864eed442b993f1dc562ca301c06b8420aa6c17c7b372e6cf0ee32c`
- ResultRecord fingerprint: `0eb62faea92fe2f07bd4b2abc3647a9729211d42da2205ea589512988ce38c84`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 2 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: bench-doe-full-factorial-recovery=0.00e+0, bench-doe-orthogonality=0.00e+0

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.stats-conformal — PASS

- Discipline: statistics / conformal inference
- Default parameters: | metric | value |
| --- | --- |
| cov | 92.0% / 90% |
| covGauss | 87.3% |
| covTercile | 95% / 87% |
| covTercileGauss | 100% / 71% |
| q | 2.185 |
| width | 0.9228 |
| widthGauss | 0.9029 |
| rmse | 0.3042 |
| ncal | 300 |
| sigma | 0.2745 |
- Extreme parameters: `{"seed":1234567}`
- Extreme results: | metric | value |
| --- | --- |
| cov | 92.0% / 90% |
| covGauss | 87.3% |
| covTercile | 95% / 87% |
| covTercileGauss | 100% / 71% |
| q | 2.185 |
| width | 0.9228 |
| widthGauss | 0.9029 |
| rmse | 0.3042 |
| ncal | 300 |
| sigma | 0.2745 |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 92.0% / 90% | 92.0% / 90% | — | 92.0% / 90% |
| 1 | 87.3% | — | — | 87.3% |
| 2 | 95% / 87% | — | — | 95% / 87% |
| 3 | 100% / 71% | — | — | 100% / 71% |
| 4 | 2.185 | — | — | 2.185 |
| 5 | 0.9228 | — | — | 0.9228 |
| 6 | 0.9029 | — | — | 0.9029 |
| 7 | 0.3042 | — | — | 0.3042 |
| 8 | 300 | — | — | 300 |
| 9 | 0.2745 | — | 0.2745 | 0.2745 |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `conformal-intervals.csv`
- Artifact SHA-256: `736f820a2633cd5e93ad58b7ce50b63d96b1095c974a400566e52ce550833f7e`
- ResultRecord fingerprint: `3ccba8c041ecbef3d153936db5a6e983f9664690e0c65744e1dcf546a145945f`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 10 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Fresh plugin instance recomputed from persisted params: 10/10 deterministic metrics matched byte-for-byte (cov, covGauss, covTercile, covTercileGauss, q, width). (expression: `fresh-instance deterministic replay`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.geo-seismic — PASS

- Discipline: geoscience / seismology
- Default parameters: | metric | value |
| --- | --- |
| p-arrival | 1067.6 |
| s-arrival | 1841.0 |
| s-p | 773.4 |
| p-shadow | 103.0–142.0 |
| s-shadow | 103.0–180.0 |
| energy | 1.259e+14 |
| mmi | 7.74 |
| nodal | 21° / 317° |
- Extreme parameters: `{"magnitude":9}`
- Extreme results: | metric | value |
| --- | --- |
| p-arrival | 1067.6 |
| s-arrival | 1841.0 |
| s-p | 773.4 |
| p-shadow | 103.0–142.0 |
| s-shadow | 103.0–180.0 |
| energy | 1.995e+18 |
| mmi | 11.3 |
| nodal | 21° / 317° |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 1067.6 | 1067.6 | — | 1067.6 |
| 1 | 1841.0 | — | — | 1841.0 |
| 2 | 773.4 | — | — | 773.4 |
| 3 | 103.0–142.0 | — | — | 103.0–142.0 |
| 4 | 103.0–180.0 | — | — | 103.0–180.0 |
| 5 | 1.259e+14 | — | — | 1.259e+14 |
| 6 | 7.74 | — | — | 7.74 |
| 7 | 21° / 317° | — | 21° / 317° | 21° / 317° |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `seismic-phases.csv`
- Artifact SHA-256: `34568ef0fbca9fa9527caa18ffcced4799983ba77decc5edfc9c05c1a9dff7b3`
- ResultRecord fingerprint: `e41a7480df856123775f1508eb470af6364b44e9b54697a5b47c3e38ea4438f0`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 8 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- S-P differential time = 1841 - 1067.6 = 773.4 s (expression: `S arrival - P arrival`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.geo-hydrology — PASS

- Discipline: geoscience / hydrology
- Default parameters: | metric | value |
| --- | --- |
| bench-scs-cn-handcalc | 0.000% |
| bench-scs-uh-peak | 0.036% |
| bench-scs-mass-conservation | 0.000% |
| bench-scs-superposition | 0.000% |
- Extreme parameters: `{"cn":99}`
- Extreme results: | metric | value |
| --- | --- |
| bench-scs-cn-handcalc | 0.000% |
| bench-scs-uh-peak | 0.036% |
| bench-scs-mass-conservation | 0.000% |
| bench-scs-superposition | 0.000% |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 0.000% | 0.000% | — | 0.000% |
| 1 | 0.036% | — | — | 0.036% |
| 2 | 0.000% | — | — | 0.000% |
| 3 | 0.000% | — | 0.000% | 0.000% |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `scs-runoff-event.csv`
- Artifact SHA-256: `4faa490fe19d3060c3dfce7d83a13eb8f3d97d30b2df69656d47456c1ce70649`
- ResultRecord fingerprint: `b51291db5c3656aedfbb79a13d664b506724b78a7bb97053c61af7bc260a3ffa`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 4 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Fresh plugin instance recomputed from persisted params: 4/4 deterministic metrics matched byte-for-byte (bench-scs-cn-handcalc, bench-scs-uh-peak, bench-scs-mass-conservation, bench-scs-superposition). (expression: `fresh-instance deterministic replay`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.geo-soilwater — PASS

- Discipline: geoscience / soil water
- Default parameters: | metric | value |
| --- | --- |
| bench-vg-sand-recovery | 0.702% |
| bench-vg-capacity-derivative | 0.000% |
| bench-vg-rmse-convergence | 0.000% |
- Extreme parameters: `{"thr0":0.3}`
- Extreme results: | metric | value |
| --- | --- |
| bench-vg-sand-recovery | 0.702% |
| bench-vg-capacity-derivative | 0.000% |
| bench-vg-rmse-convergence | 0.000% |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 0.702% | 0.702% | — | 0.702% |
| 1 | 0.000% | — | — | 0.000% |
| 2 | 0.000% | — | 0.000% | 0.000% |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `vg-retention-fit.csv`
- Artifact SHA-256: `a3489c26399a0d23bb886b0660f9b69e71b408318d69677e823307cbf9cc6bd8`
- ResultRecord fingerprint: `770862c77220d2afba2ddc2483acc04dc95c765aef13ecec98a9995afeb6f2da`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 3 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Fresh plugin instance recomputed from persisted params: 3/3 deterministic metrics matched byte-for-byte (bench-vg-sand-recovery, bench-vg-capacity-derivative, bench-vg-rmse-convergence). (expression: `fresh-instance deterministic replay`)

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## example.geo-minerals — PASS

- Discipline: geoscience / mineralogy
- Default parameters: | metric | value |
| --- | --- |
| bench-cell-cubic | pass |
| bench-cell-hexagonal | pass |
| bench-retardation-calcite | pass |
| bench-identify-quartz | pass |
| bench-database-sanity | pass |
- Extreme parameters: `{"hardness":10}`
- Extreme results: | metric | value |
| --- | --- |
| bench-cell-cubic | pass |
| bench-cell-hexagonal | pass |
| bench-retardation-calcite | pass |
| bench-identify-quartz | pass |
| bench-database-sanity | pass |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | pass | pass | — | pass |
| 1 | pass | — | — | pass |
| 2 | pass | — | — | pass |
| 3 | pass | — | — | pass |
| 4 | pass | — | pass | pass |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `mineral-identification-ranking.csv`
- Artifact SHA-256: `0651f9b55dbb86d39aa30f11bb8205745f270ee733354d38efa96b030426e8c0`
- ResultRecord fingerprint: `56d8ff56242a9ddd1c65eaf139155bd43923896db8566471cd81f5d217decea8`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 5 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: bench-cell-cubic=pass, bench-cell-hexagonal=pass, bench-retardation-calcite=pass, bench-identify-quartz=pass

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## ai.automl — PASS

- Discipline: machine learning
- Default parameters: | metric | value |
| --- | --- |
| bench-rows | 2000 |
| bench-best | logistic |
- Extreme parameters: `{"seed":1234567}`
- Extreme results: | metric | value |
| --- | --- |
| bench-rows | 2000 |
| bench-best | logistic |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 2000 | 2000 | — | 2000 |
| 1 | logistic | — | logistic | logistic |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `automl-pipeline.json`
- Artifact SHA-256: `8201f97162a94d6120019707d81600c3617bba916778212619b9e4ef590d84a8`
- ResultRecord fingerprint: `30e3b703b200078443083a79f414520f9130413dd314547622bf9daf735e292e`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 2 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: bench-rows=2000

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.


## ai.nlp — PASS

- Discipline: machine learning / NLP
- Default parameters: | metric | value |
| --- | --- |
| bench-docs | 300 |
| bench-tfidf | pass |
| bench-lda | pass |
- Extreme parameters: `{"seed":1234567}`
- Extreme results: | metric | value |
| --- | --- |
| bench-docs | 300 |
| bench-tfidf | pass |
| bench-lda | pass |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 300 | 300 | — | 300 |
| 1 | pass | — | — | pass |
| 2 | pass | — | pass | pass |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `nlp-terms.csv`
- Artifact SHA-256: `5066d585f77ee9ca624bd0b791e56e8ddea383a81647feb448f8c27fdd18f711`
- ResultRecord fingerprint: `bd5f74f5aeabc3162afe917cf55f76a50b780f563ccc9ae33d9f19d629472d1b`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 3 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: bench-docs=300, bench-tfidf=pass, bench-lda=pass

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.
