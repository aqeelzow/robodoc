# Demo phrases

**Status: not voice-tested yet.** Every line below is verified end to end through the MCP server against P2's bridge (`npm run smoke`, all ✓). What still has to happen on the demo laptop: say each phrase **5 times** in VoiceOS, mark the result here, and fix the tool description in `tools.js` for anything below 5/5. Until then treat the "Say" column as the phrasing the descriptions are written for.

## Prelim script
| Demo line | Say | Tool call it should make | Spoken reply | Voice 5/5? |
|---|---|---|---|---|
| Open CT | "Pull up Jordan's CT from Tuesday." | `open_study {modality: CT, when: tuesday}` | Opening the CT abdomen from Tuesday. | ☐ |
| Middle | "Go to the middle." | `change_slice {position: middle}` | Slice 31 of 61. | ☐ |
| Zoom | "Zoom into the upper right." | `zoom_image {action: in, region: upper_right}` | Zoomed into the upper right. | ☐ |
| Window | "Switch to soft tissue window." | `set_window {preset: soft_tissue}` | Soft tissue window. | ☐ |
| AR (if it ships) | "Show the overlay." | `toggle_ar_overlay {visible: true}` | Overlay on. | ☐ |
| AR scroll | "Go forward ten slices." | `change_slice {delta: 10}` | Slice 41 of 61. | ☐ |
| Hand | "Hand me the scalpel." → approve card | `hand_instrument {instrument: scalpel}` | Handing scalpel to surgeon. | ☐ |
| Stop | No voice line. Press **STOP** or Ctrl+Alt. Voice stop is removed. | none | | |
| Reset robot | "Reset the robot." → approve card | `reset_robot` | All instruments are back on the tray. | ☐ |
| Count | "Count instruments." | `count_instruments` | 6 of 7 on the tray. Scalpel is with the surgeon. | ☐ |
| Between judges | "Reset everything." → approve card (or press the button) | `reset_all` | Reset. Ready for the next case. | ☐ |

Note on "Reset.": a bare "reset" could go to `reset_robot`, `reset_view` or `reset_all`. Say **"reset the robot"** in the demo.

## Finals extras
| Say | Tool call | Reply |
|---|---|---|
| "Hand me the forceps." (while the arm is busy) | `hand_instrument {forceps}` | Queued: hand the forceps after the scalpel. |
| "Show me today's chest X-ray." | `open_study {modality: XR, when: today}` | Opening the chest X-ray from today. |
| "Return the scalpel." | `return_instrument {scalpel}` | Returning scalpel to the tray. |
| "Are we missing anything?" | `count_instruments` | All 7 instruments accounted for. |

## Swap (one motion: hand one, take one back)
| Say | Tool call | Reply |
|---|---|---|
| "Hand me the suction and take the hemostat." | `swap_instruments {give: suction, take: hemostat}` | Handing suction and taking back the hemostat. |
| "Swap the clamp for the scissors." | `swap_instruments {give: scissors, take: hemostat}` | Handing scissors and taking back the hemostat. |
| "Trade you the forceps for the suction." | `swap_instruments {give: suction, take: forceps}` | Handing suction and taking back the forceps. |
| "Here, take this hemostat, give me the suction." | `swap_instruments {give: suction, take: hemostat}` | Handing suction and taking back the hemostat. |
| "I'm done with the scalpel, pass the forceps." | `swap_instruments {give: forceps, take: scalpel}` | Handing forceps and taking back the scalpel. |

When the swap finishes (scene or 10 s fallback): "Suction is with the surgeon. Hemostat is back on the tray."

## Scenario mode
| Scenario | Say, in order |
|---|---|
| 1. Bleed | "Hand me the suction" → click the blood → "hand me the clamp" → click the artery |
| 2. Check the CT, then clip | "Pull up the CT from Tuesday" → "zoom into the upper left" → "hand me the clamp" → click the cystic duct. Bonus: "soft tissue window" |
| 3. Count before closing | "Count instruments" → click the forceps in the field → "return the forceps" → "count instruments". Bonus: "pull up the chest X-ray" |

## Multi-step to try
- "Pull up the CT from Tuesday and zoom into the upper right." Expect two calls: `open_study`, then `zoom_image`.
- "Hand me the suction, then the clamp." Expect two `hand_instrument` calls back to back. Replies: "Handing suction to surgeon." then "Queued: hand the hemostat after the suction." The arm starts the clamp as soon as the suction lands (queue holds 3; STOP clears it).
- "Hand me the scalpel twice." The second call fails cleanly: "The scalpel is already on the way to you."

## Synonyms the server and MCP both accept
clamp → hemostat, needle holder → needle_driver, tweezers / pickups → forceps, knife / blade → scalpel, sucker → suction.

## Latency
MCP to bridge round trip is under 10 ms. Speech to action is dominated by VoiceOS; measure it on the demo laptop and give the number to Person 5.

## Phrases to avoid
- Bare "reset" (ambiguous, see above).
- "Stop". It does nothing by design; use the button.
- Fill in anything that fails voice testing.
