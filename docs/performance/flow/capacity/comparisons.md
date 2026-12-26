# Registered playback comparisons

[Capacity decisions](README.md) · [Study overview](../README.md) · [Raw sessions](../runs/)

| Arm | Treatment |
| --- | --- |
| A | JavaScript NAP-INC |
| B | Rust NAP-INC |
| C | Rust NAP-FLOW |
| D | retained FLOW iframe |
| E | retained FLOW Wasm |
| F | retained FLOW mixed |
| I | corrected FLOW iframe |
| W | corrected FLOW Wasm |
| M | corrected FLOW mixed |
| P | alternate iframe placement |
| R | local relay |

Each row is one declared four-pair comparison. M / C / P counts matched, clean from Play in both arms and matching startup PCM. CPU and main show median paired savings per delivered audio second. Physical and RSS show median paired reductions in time-weighted MiB. Dispatch is the paired reduction in p99 milliseconds. Headroom is the paired increase in p01 frames. Positive signs point in the favorable direction. A partial numeric subset is marked in parentheses. A dash means unavailable.

The margin column checks observed deadlines and the two protected tails. Descriptive changes can survive incomplete evidence or an unhealthy pair. The primary CPU and route claims have additional gates on the [decision page](README.md).

## Web · 16 processors for 15 seconds

| Pair | M / C / P | Total CPU | Host main | Physical | RSS | Dispatch | Headroom | Margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A → I | 4 / 4 / 4 | -1.78% | — | — | — | -0.2 | -128 | not met |
| D → I | 4 / 4 / 4 | +9.74% | — | — | — | +0.5 | 0 | met |
| C → I | 4 / 4 / 4 | +1.31% | — | — | — | -1.5e-8 | -128 | not met |
| A → D | 4 / 4 / 4 | -17.31% | — | — | — | -0.75 | -128 | not met |
| C → D | 4 / 4 / 4 | -11.67% | — | — | — | -0.4 | -128 | not met |
| A → B | 4 / 4 / 4 | -2.03% | — | — | — | 0 | 0 | met |
| B → C | 4 / 4 / 4 | -1.46% | — | — | — | -0.2 | 0 | not met |
| D → E | 3 / 3 / 3 | +16.98% (3/4) | — | — | — | +1.8 (3/4) | 0 (3/4) | unverified |
| D → F | 4 / 4 / 4 | +7.07% | — | — | — | +1.55 | +128 | met |
| I → W | 4 / 4 / 4 | +22.08% | — | — | — | +1.7 | +128 | met |
| I → M | 4 / 4 / 4 | +7.63% | — | — | — | +1 | +128 | met |
| E → W | 3 / 3 / 3 | +17.09% (3/4) | — | — | — | +0.3 (3/4) | 0 (3/4) | unverified |
| F → M | 4 / 4 / 4 | +10.26% | — | — | — | +0.15 | 0 | met |
| A → W | 4 / 4 / 4 | +17.43% | — | — | — | +1.45 | 0 | met |
| A → M | 4 / 4 / 4 | +2.06% | — | — | — | +0.5 | 0 | met |
| A → E | 3 / 3 / 3 | +4.88% (3/4) | — | — | — | +1.2 (3/4) | 0 (3/4) | unverified |
| A → F | 4 / 4 / 4 | -9.15% | — | — | — | +0.8 | 0 | met |
| C → E | 3 / 3 / 3 | +10.16% (3/4) | — | — | — | +1.4 (3/4) | 0 (3/4) | unverified |
| C → F | 4 / 4 / 4 | -1.66% | — | — | — | +1 | 0 | met |

## Web · 32 processors for 15 seconds

| Pair | M / C / P | Total CPU | Host main | Physical | RSS | Dispatch | Headroom | Margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A → I | 4 / 4 / 4 | -3.03% (2/4) | — | — | — | -0.4 | -256 | not met |
| D → I | 4 / 4 / 4 | +12.08% (3/4) | — | — | — | +0.75 | +256 | met |
| C → I | 4 / 4 / 4 | +1.86% (3/4) | — | — | — | +0.1 | 0 | met |
| A → D | 4 / 4 / 4 | -16.07% (3/4) | — | — | — | -1 | -512 | not met |
| C → D | 4 / 4 / 4 | -11.37% | — | — | — | -0.55 | -128 | not met |
| A → B | 4 / 4 / 4 | -0.61% (3/4) | — | — | — | 0 | -256 | not met |
| B → C | 4 / 4 / 4 | -2.15% | — | — | — | -0.5 | -128 | not met |
| D → E | 4 / 3 / 4 | +17.19% | — | — | — | +3.45 | +384 | unverified |
| D → F | 4 / 4 / 4 | +5.51% | — | — | — | +2.6 | +256 | met |
| I → W | 4 / 4 / 4 | +18.52% (3/4) | — | — | — | +3.8 | +256 | met |
| I → M | 4 / 4 / 4 | +5.31% (3/4) | — | — | — | +2.45 | +256 | met |
| E → W | 4 / 3 / 4 | +16.6% | — | — | — | +1.15 | 0 | unverified |
| F → M | 4 / 4 / 4 | +14.17% | — | — | — | +0.55 | +256 | met |
| A → W | 4 / 4 / 4 | +25.13% (3/4) | — | — | — | +3.45 | 0 | met |
| A → M | 4 / 4 / 4 | +7.59% (3/4) | — | — | — | +1.95 | 0 | met |
| A → E | 4 / 3 / 4 | +9.73% (3/4) | — | — | — | +2.25 | 0 | unverified |
| A → F | 4 / 4 / 4 | -8.43% (3/4) | — | — | — | +1.55 | -256 | not met |
| C → E | 4 / 3 / 4 | +6.8% | — | — | — | +2.75 | +256 | unverified |
| C → F | 4 / 4 / 4 | -4.42% | — | — | — | +2.05 | 0 | met |
| R → I | 4 / 4 / 4 | +5.25% (2/4) | — | — | — | +0.15 | 0 | met |
| I → P | 4 / 3 / 4 | -4.77% (3/4) | — | — | — | +0.85 | +256 | unverified |

## Web · 64 processors for 15 seconds

| Pair | M / C / P | Total CPU | Host main | Physical | RSS | Dispatch | Headroom | Margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A → I | 4 / 3 / 3 | -6.57% (1/4) | — | — | — | +0.3 | +128 | not met |
| D → I | 3 / 0 / 0 | — | — | — | — | +28.5 (3/4) | +1280 (3/4) | not met |
| C → I | 4 / 3 / 3 | -1.49% (1/4) | — | — | — | +12.3 | +640 | not met |
| A → D | 3 / 0 / 0 | — | — | — | — | -27.6 (3/4) | -1280 (3/4) | not met |
| C → D | 3 / 0 / 0 | — | — | — | — | -26.2 (3/4) | -1280 (3/4) | not met |
| A → B | 4 / 3 / 3 | +0.31% (3/4) | — | — | — | +0.05 | 0 | not met |
| B → C | 4 / 3 / 3 | -5.33% (3/4) | — | — | — | -11.75 | -512 | not met |
| D → E | 3 / 0 / 0 | — | — | — | — | +40.7 (3/4) | +2048 (3/4) | not met |
| D → F | 2 / 0 / 0 | — | — | — | — | +31.95 (2/4) | +1408 (2/4) | not met |
| I → W | 4 / 4 / 4 | +20.44% (1/4) | — | — | — | +12.2 | +640 | met |
| I → M | 4 / 4 / 4 | +14.9% (1/4) | — | — | — | +9.45 | +384 | met |
| E → W | 4 / 4 / 4 | +17.37% (2/4) | — | — | — | -0.15 | 0 | not met |
| F → M | 3 / 3 / 3 | +17.09% (3/4) | — | — | — | +3.6 (3/4) | -256 (3/4) | unverified |
| A → W | 4 / 3 / 3 | +19.53% (3/4) | — | — | — | +12.45 | +768 | not met |
| A → M | 4 / 3 / 3 | +9.83% (3/4) | — | — | — | +9.75 | +384 | not met |
| A → E | 4 / 3 / 3 | +4.94% (2/4) | — | — | — | +11.95 | +640 | not met |
| A → F | 3 / 2 / 2 | -8.13% (2/4) | — | — | — | +5.6 (3/4) | +512 (3/4) | not met |
| C → E | 4 / 3 / 3 | +10.32% (2/4) | — | — | — | +23.2 | +1024 | not met |
| C → F | 3 / 2 / 2 | -3.25% (2/4) | — | — | — | +19.3 (3/4) | +1024 (3/4) | not met |
| R → I | 4 / 4 / 4 | — | — | — | — | -0.4 | 0 | not met |
| P → I | 4 / 3 / 3 | +1.84% (1/4) | — | — | — | +7.85 | +512 | unverified |

## Web · 96 processors for 15 seconds

| Pair | M / C / P | Total CPU | Host main | Physical | RSS | Dispatch | Headroom | Margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A → I | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| D → I | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| C → I | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| A → D | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| C → D | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| A → B | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| B → C | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| D → E | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| D → F | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| I → W | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| I → M | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| E → W | 4 / 4 / 4 | +18.25% | — | — | — | +1.05 | +256 | met |
| F → M | 4 / 4 / 4 | +15.62% (3/4) | — | — | — | +3.35 | +256 | met |
| A → W | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| A → M | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| A → E | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| A → F | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| C → E | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| C → F | 0 / 0 / 0 | — | — | — | — | — | — | unverified |

## Web · 64 processors for 300 seconds

| Pair | M / C / P | Total CPU | Host main | Physical | RSS | Dispatch | Headroom | Margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A → I | 4 / 4 / 4 | +2.18% (1/4) | — | — | — | +1.95 | -256 | not met |
| D → I | 4 / 0 / 0 | — | — | — | — | +12.85 | +512 | unverified |
| A → D | 4 / 0 / 0 | — | — | — | — | -10.95 | -768 | not met |

## Desktop · 16 processors for 15 seconds

| Pair | M / C / P | Total CPU | Host main | Physical | RSS | Dispatch | Headroom | Margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A → I | 4 / 4 / 4 | -3.28% | — | — | — | -0.15 | 0 | not met |
| D → I | 4 / 4 / 4 | +10.83% | — | — | — | +0.4 | 0 | met |
| C → I | 4 / 3 / 4 | +3.16% (3/4) | — | — | — | +0.15 | 0 | unverified |
| A → D | 4 / 4 / 4 | -18.32% | — | — | — | -0.55 | 0 | not met |
| C → D | 4 / 3 / 4 | -6.23% (3/4) | — | — | — | -0.2 | 0 | not met |
| A → B | 3 / 3 / 3 | -1.16% (3/4) | — | — | — | -0.1 (3/4) | 0 (3/4) | unverified |
| B → C | 3 / 2 / 3 | -7.19% (2/4) | — | — | — | -0.6 (3/4) | -128 (3/4) | unverified |
| D → E | 4 / 4 / 4 | +19.81% | — | — | — | +2.25 | +64 | met |
| D → F | 4 / 4 / 4 | +7.61% | — | — | — | +1.4 | 0 | met |
| I → W | 4 / 3 / 4 | +16.48% (3/4) | — | — | — | +1.4 | +64 | not met |
| I → M | 4 / 4 / 4 | +3.69% | — | — | — | +0.85 | 0 | met |
| E → W | 4 / 3 / 4 | +8.03% (3/4) | — | — | — | -0.35 | -64 | not met |
| F → M | 4 / 4 / 4 | +6.9% | — | — | — | -0.5 | 0 | not met |
| A → W | 4 / 3 / 4 | +12.86% (3/4) | — | — | — | +1.4 | 0 | not met |
| A → M | 4 / 4 / 4 | -1.68% | — | — | — | +0.25 | 0 | not met |
| A → E | 4 / 4 / 4 | +4.68% | — | — | — | +1.45 | 0 | met |
| A → F | 4 / 4 / 4 | -10.9% | — | — | — | +0.75 | 0 | met |
| C → E | 4 / 3 / 4 | +10.95% (3/4) | — | — | — | +1.85 | +128 | unverified |
| C → F | 4 / 3 / 4 | +0.31% (3/4) | — | — | — | +1.25 | +64 | unverified |

## Desktop · 32 processors for 15 seconds

| Pair | M / C / P | Total CPU | Host main | Physical | RSS | Dispatch | Headroom | Margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A → I | 4 / 2 / 4 | +0.94% (1/4) | — | — | — | -0.3 | 0 | not met |
| D → I | 4 / 1 / 4 | +9.47% (2/4) | — | — | — | +0.55 | 0 | not met |
| C → I | 4 / 2 / 4 | +8.65% (2/4) | — | — | — | +0.15 | 0 | not met |
| A → D | 4 / 2 / 4 | -9.17% (2/4) | — | — | — | -0.85 | 0 | not met |
| C → D | 4 / 2 / 4 | -1.89% (2/4) | — | — | — | -0.3 | 0 | not met |
| A → B | 4 / 3 / 4 | -1.77% (2/4) | — | — | — | +0.1 | 0 | not met |
| B → C | 4 / 3 / 4 | -6.39% (3/4) | — | — | — | -0.55 | 0 | not met |
| D → E | 4 / 2 / 4 | +12.22% (3/4) | — | — | — | +4.15 | +128 | not met |
| D → F | 4 / 2 / 4 | +9.9% (3/4) | — | — | — | +3.05 | +128 | not met |
| I → W | 4 / 3 / 4 | +20.65% (3/4) | — | — | — | +4 | +128 | not met |
| I → M | 4 / 1 / 4 | +8.45% (2/4) | — | — | — | +2.45 | +128 | not met |
| E → W | 4 / 4 / 4 | +10.14% | — | — | — | +0.4 | 0 | met |
| F → M | 4 / 2 / 4 | +7.84% (3/4) | — | — | — | +0.1 | 0 | not met |
| A → W | 4 / 3 / 4 | +15.12% (2/4) | — | — | — | +3.6 | +128 | not met |
| A → M | 4 / 2 / 4 | +4.21% (2/4) | — | — | — | +2.2 | +128 | not met |
| A → E | 4 / 3 / 4 | +3.91% (2/4) | — | — | — | +3.15 | +128 | not met |
| A → F | 4 / 2 / 4 | -2.24% (2/4) | — | — | — | +2.1 | +128 | not met |
| C → E | 4 / 3 / 4 | +11.34% (3/4) | — | — | — | +3.65 | +128 | not met |
| C → F | 4 / 3 / 4 | +9% (3/4) | — | — | — | +2.5 | +128 | not met |
| R → I | 4 / 3 / 4 | +3.07% (2/4) | — | — | — | +0.05 | 0 | not met |
| I → P | 4 / 1 / 4 | -0.55% (1/4) | — | — | — | +1 | 0 | not met |

## Desktop · 64 processors for 15 seconds

| Pair | M / C / P | Total CPU | Host main | Physical | RSS | Dispatch | Headroom | Margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A → I | 4 / 3 / 4 | +1.7% (3/4) | — | — | — | +6.55 | +320 | not met |
| D → I | 4 / 0 / 0 | — | — | — | — | +47.7 | +1216 | not met |
| C → I | 4 / 1 / 1 | — | — | — | — | +15.95 | +768 | not met |
| A → D | 4 / 0 / 0 | — | — | — | — | -42.5 | -960 | not met |
| C → D | 4 / 0 / 0 | — | — | — | — | -31.5 | -448 | not met |
| A → B | 4 / 3 / 4 | +0.13% (2/4) | — | — | — | +0.8 | 0 | not met |
| B → C | 4 / 1 / 1 | — | — | — | — | -7.05 | -320 | not met |
| D → E | 4 / 0 / 0 | — | — | — | — | +62.1 | +1792 | not met |
| D → F | 4 / 0 / 0 | — | — | — | — | +57.1 | +1472 | not met |
| I → W | 4 / 4 / 4 | +22.9% | — | — | — | +13.85 | +640 | met |
| I → M | 4 / 3 / 4 | +7.1% (3/4) | — | — | — | +10.4 | +512 | not met |
| E → W | 4 / 3 / 4 | +13.99% (3/4) | — | — | — | +0.7 | +64 | unverified |
| F → M | 4 / 2 / 4 | +12.65% (2/4) | — | — | — | +1.6 | +128 | not met |
| A → W | 4 / 3 / 4 | +25% (3/4) | — | — | — | +20.45 | +960 | not met |
| A → M | 4 / 2 / 4 | +10.6% (2/4) | — | — | — | +17.15 | +832 | not met |
| A → E | 4 / 2 / 4 | +10.68% (2/4) | — | — | — | +19.75 | +896 | not met |
| A → F | 4 / 2 / 4 | -2.39% (2/4) | — | — | — | +16.05 | +704 | not met |
| C → E | 4 / 1 / 1 | — | — | — | — | +26.45 | +1216 | not met |
| C → F | 4 / 0 / 1 | — | — | — | — | +22.6 | +1024 | not met |
| R → I | 4 / 3 / 4 | +5.63% (3/4) | — | — | — | +1.4 | 0 | unverified |
| P → I | 4 / 1 / 1 | +0.5% (1/4) | — | — | — | +9.9 | +448 | unverified |

## Desktop · 96 processors for 15 seconds

| Pair | M / C / P | Total CPU | Host main | Physical | RSS | Dispatch | Headroom | Margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A → I | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| D → I | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| C → I | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| A → D | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| C → D | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| A → B | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| B → C | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| D → E | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| D → F | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| I → W | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| I → M | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| E → W | 4 / 2 / 4 | +14.51% (2/4) | — | — | — | +0.8 | +64 | not met |
| F → M | 4 / 3 / 4 | +11.12% (3/4) | — | — | — | +2.15 | +128 | unverified |
| A → W | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| A → M | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| A → E | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| A → F | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| C → E | 0 / 0 / 0 | — | — | — | — | — | — | unverified |
| C → F | 0 / 0 / 0 | — | — | — | — | — | — | unverified |

## Desktop · 64 processors for 300 seconds

| Pair | M / C / P | Total CPU | Host main | Physical | RSS | Dispatch | Headroom | Margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A → I | 4 / 0 / 4 | — | — | — | — | +5.5 | +256 | not met |
| D → I | 4 / 0 / 0 | — | — | — | — | +17.2 | +768 | not met |
| A → D | 4 / 0 / 0 | — | — | — | — | -12.05 | -576 | not met |
