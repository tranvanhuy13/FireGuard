# Test report decisions: BUG-021–024

These decisions supersede the expectations in the supplied test report for the
listed cases. They do not retroactively turn an unverified result into Pass.
No database schema or application validation change is required.

| Case | Correct expectation | Execution policy |
| --- | --- | --- |
| BUG-021 / TC_LOG_EDGE_011 | A server 401 clears both auth_header and user_profile and redirects to login. Seed once per browser context, never again on the redirected login document. Test startup rejection separately from an initialized session becoming invalid. | Always run the mocked browser regression; do not skip. |
| BUG-022 / TC_CAM_EDGE_003 | Names are plain text, trimmed and nonempty, maximum 255 characters. Accept 255, reject 256/500. An HTML-looking string may be stored but must render as text without executing. | Run API-schema boundary tests and browser escaping/layout checks. No arbitrary 50-character limit or HTML stripping. |
| BUG-023 / TC_FGT_EDGE_002 | Reload returns to OTP verification because the verified OTP exists only in React memory. Do not persist the OTP in storage or URLs. | Test this intended behavior rather than skip. Persisting step 2 would require a separately designed short-lived, single-use backend reset credential. |
| BUG-024 / TC_DET_009 | Performance acceptance belongs to a declared hardware/source configuration. Capture, inference and stream FPS are different metrics; inference latency is not end-to-end alert latency. | Skip only the hardware benchmark on CI without its declared camera/hardware, recording the reason. Keep detection logic tests enabled. On the acceptance environment, a measured result below an agreed threshold remains Fail, not Skip. |

## Benchmark prerequisites

Record CPU/GPU, model hash, source protocol, source resolution and configured FPS,
network conditions, camera count and AI settings. Warm up before sampling and use
a sufficiently long interval (at least 30 seconds); report duration and repeated
measurements. Measure capture, inference and delivery independently. A 4–5 second
Wi-Fi capture observation cannot identify a CPU bottleneck by itself.

Do not claim the <500ms inference observation proves <500ms detection-to-alert
latency. Confirmation windows and notification delivery must be measured too.

## Report maintenance

Keep original observations as historical evidence. Mark BUG-021 as a test-fixture
defect only after rerunning corrected tests. Reclassify BUG-022/023 as expectation
corrections with the behavior above, not unexecuted Pass results. Keep BUG-024
pending acceptance on declared hardware. This document does not overwrite the
user's Downloads workbook or assert a new total number of passing test cases.
