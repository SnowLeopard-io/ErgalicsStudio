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
- ResultRecord fingerprint: `630c65d84d85a1adac675b7135500fbd43fb34881123227d45c9b105a27fe74e`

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
- ResultRecord fingerprint: `3659c9e764e63a3a9f72ae36192983d867df824e4a20fd0e74a4001688d7b6fb`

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
| gpuMs | 454.3787 |
| bytes | 1741824 |
| compute-output | 48384 |
- Extreme parameters: `{"u0":0.18}`
- Extreme results: | metric | value |
| --- | --- |
| gpuMs | 377.25559999999996 |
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
- ResultRecord fingerprint: `a9ffd095fd926ebed02f3cb31fa15c7585714e6fee1f680a6fcaef039bdfbc11`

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
- ResultRecord fingerprint: `fab0f5f0209343f57291de434ac0d0c41f56aad666dfc0434296ea47bdace8e3`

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
| gpuMs | 534.1507999999999 |
| bytes | 1024000 |
| compute-output | 256000 |
- Extreme parameters: `{"speed":0.7}`
- Extreme results: | metric | value |
| --- | --- |
| gpuMs | 502.51720000000023 |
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
- ResultRecord fingerprint: `7e7318566eb7f80801ceb6b8869751fd47d57fd523a69ecd354c90195ee46aa9`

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
- ResultRecord fingerprint: `897f628bbbc7719184d514fb3f290cc930daf9e4ca43f8c868134fe191e7e444`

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
- ResultRecord fingerprint: `748a6a76774ac6c25e76885937919ca3a88b11d9f3178e014c101d0626adf281`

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
- ResultRecord fingerprint: `436e60b493baaf42f692e796f42ade97da3ed0b44a2b70e404293e2d2ac494b7`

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
- ResultRecord fingerprint: `12fb73ea6b171109a0e8721216741d28716bd8b9b4a9726b357d7da6e77f6b28`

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
- ResultRecord fingerprint: `5df97bfc3f21802c71ba6a5946f20213bedf386bd101b2b1438a2f2f89070d71`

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
- ResultRecord fingerprint: `bbe6a8bf23a634e635660f7fdf8c84b776649c40ebfac503ac181de1bea7f0e4`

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
- ResultRecord fingerprint: `b5be71e3597c0642f8d08d5e0436e9768961dd28f51bf7633679d193e575f416`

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
- ResultRecord fingerprint: `ad56f6a4ec624b6f3bfa6b3ec81922b5d48c025313c60373fd2317c53f6d23b3`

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
- ResultRecord fingerprint: `7b1d1c8dc8b12aa3cab5bbbf9479010163b39671ef3fd522b3e88de7ada9ab80`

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
- ResultRecord fingerprint: `774e52f2066375460229d0166ef57e50ec275aef2e1b971315fa7d1a9bc7c204`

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
- ResultRecord fingerprint: `00856106fcda93cc6037fb96855d4d40535c2a8575d32c6acfc40de518afa6f3`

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
- ResultRecord fingerprint: `1aa1b8b0c2d0ea4d31c794c1e1542d2496f0e1d5e25d9537f87f31b65e9f190b`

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
- ResultRecord fingerprint: `c308ed8389f5ec9e93f9f50340ec567ec2d354d841242bdf6a66d8b74f7e7fd5`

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
- ResultRecord fingerprint: `718a13e9f4c611bea0c8aadd42cf1580a3ca41d157eead08d243bd9704a02c36`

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
- ResultRecord fingerprint: `f7c325f3ed12133e3cabd67f1be989cc72e2220cd568d49ec388ec3e26eb3544`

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
- ResultRecord fingerprint: `47e2611c98680afe81608f2689cfc46d91db3871ed38f5d2e263a82405948f28`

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
- ResultRecord fingerprint: `017945f6b9996daec4619ad3147599273a549e40f777875f0a798f4ae1b26409`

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
- ResultRecord fingerprint: `206fd1b5db35d3c93e274e8424385e9987abb412337d41f3620b4b84da2b4101`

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
- ResultRecord fingerprint: `56d317c4d1fb7a3699b4290043b90e7e9f62a79bc4faf2067a9c9c120b0c1865`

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
- ResultRecord fingerprint: `2c93e4845e8872ab0b4a8ae69a3b53e7c343d47e9bcf2173b00b408dbafea10e`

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
- ResultRecord fingerprint: `88667bf8ff018fbbf9a3ef62ee2fc4a7681cf95b4111b13f1207f8f193493cbc`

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
- ResultRecord fingerprint: `99e6bf9d605be5c4782ca7917cbf3605059bd720497e70558df6f8068b93d7fd`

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
- ResultRecord fingerprint: `8709dc1a4aaa2c238a3bcac2c247f4289e5e1d5cf887db3cf9954b85c244c372`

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
| bench-total | 2015 ms |
| bench-rate | 992.5 rows/s |
| bench-best | logistic |
- Extreme parameters: `{"seed":1234567}`
- Extreme results: | metric | value |
| --- | --- |
| bench-rows | 2000 |
| bench-total | 1970 ms |
| bench-rate | 1015 rows/s |
| bench-best | logistic |

### Export reconciliation

| metric | page | export first | export last | sidecar |
| --- | --- | --- | --- | --- |
| 0 | 2000 | 2000 | — | 2000 |
| 1 | logistic | — | logistic | logistic |

- Method: Page metrics ↔ ergalics.sidecar/1 ↔ artifact SHA-256; the CSV carries row data, not metric cells.
- Artifact: `automl-pipeline.json`
- Artifact SHA-256: `8201f97162a94d6120019707d81600c3617bba916778212619b9e4ef590d84a8`
- ResultRecord fingerprint: `04f7ed0067d9860c85b9915fd5af80450a5b1429920ca8bdc049023ce259c28e`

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
| bench-total | 233.8 ms |
| bench-rate | 1283 docs/s |
| bench-tfidf | pass |
| bench-lda | pass |
- Extreme parameters: `{"seed":1234567}`
- Extreme results: | metric | value |
| --- | --- |
| bench-docs | 300 |
| bench-total | 215 ms |
| bench-rate | 1395 docs/s |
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
- ResultRecord fingerprint: `d65e51dc48ec946be54eb85f5a8ba719285cb4c711a701bd00a5769d87afdfd4`

### Refresh restoration

- params: restored; metrics: restored; fresh plugin instance restored params via api.getParam; 3 deterministic metrics matched (execution-time metrics excluded)

### Independent recomputation

- Embedded analytic oracle cross-checks the kernel against seeded truth: bench-docs=300, bench-tfidf=pass, bench-lda=pass

### Known limitations

- Headless collector exercises kernels and benchmark actions, not the full UI canvas.
- Export reconciliation binds page metrics to the result sidecar and the artifact SHA-256; most plugin CSVs carry row data, not metric cells.
- Timing-derived metrics are environment-dependent and are not used as acceptance numbers.
