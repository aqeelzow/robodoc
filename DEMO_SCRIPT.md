# RoboDoc demo script

**Prelim version: about 2 minutes. Rehearse this one.**
Slides: https://claude.ai/artifact/9VHDNWScz1A2t5zKQ45Lns (speaker notes on each slide)

## Roles
| Role | Who | Does |
|---|---|---|
| Speaker | [name] | Talks over the slides and the demo |
| Voice operator ("surgeon") | Person 1 | Says every voice line, wearing the headset mic |
| Driver | [name] | Switches slides and the app, presses STOP and Reset all, types fallback commands |

## Before each judge
- [ ] App open at `localhost:5173`, badge says **Live**
- [ ] Press **Reset all**: count panel says "All 7 instruments accounted for"
- [ ] VoiceOS running, headset connected
- [ ] Slides open on the cover

## Script

Voice lines marked ⚠ must be swapped for Person 1's tested phrases from `PHRASES.md` before rehearsal. If a voice line fails twice, the driver types the fallback into the text box and the speaker keeps talking. Check the fallback words against Person 2's text parser before rehearsal.

| Time | Slide or app | Say or do | Fallback (text box) |
|---|---|---|---|
| 0:00 | Problem slide | Speaker: "Once a surgeon scrubs in, they can't touch anything that isn't sterile. Every scan and every instrument goes through someone else." | |
| 0:15 | Never event slide | Speaker: "And at the end, someone counts by hand. 553 items were left inside Canadian patients in two years. It's the number one never event." | |
| 0:30 | Switch to app | Speaker: "This is RoboDoc." | |
| 0:33 | Viewer | ⚠ "Pull up Jordan's CT from Tuesday." | `open ct` |
| 0:40 | Viewer | ⚠ "Go to the middle." | `middle slice` |
| 0:45 | Viewer | ⚠ "Zoom into the upper right." | `zoom in` |
| 0:50 | Viewer | ⚠ "Switch to soft tissue window." | `soft tissue` |
| 0:55 | 3D OR | *(only if the AR overlay works)* ⚠ "Show the overlay." then "Go forward ten slices." | skip |
| 1:05 | 3D OR | ⚠ "Hand me the scalpel." Approve the confirmation card. Speaker points at the count: "6 of 7 on the tray." | `hand scalpel` |
| 1:20 | 3D OR | Driver presses the red **STOP** button (or Ctrl+Alt) while the arm moves. Speaker: "Stop never goes through AI. It's a button or a pedal, so voice stop is switched off." Then ⚠ "Reset the robot." | driver presses STOP |
| 1:35 | Count + log | ⚠ "Count instruments." App answers out loud. Speaker points at the audit log: "Every command, who gave it and what happened." | `count` |
| 1:45 | Future slide | Speaker: "The robot here is a digital twin. The same tools can drive a real arm, the hospital's imaging system and AR headsets. RoboDoc counts every instrument, every time." | |
| 2:00 | | Stop talking. Take questions. Driver presses **Reset all**. | |

## Finals extras (only if there's time)
- "Hand me the forceps" while the robot is busy: it answers "Still handing the scalpel, ask again in a moment."
- "Show me today's chest X-ray."
- "Return the scalpel." then "Count instruments." → "All 7 instruments accounted for."
- Show the "What exists today" and "How it works" slides.

## Judge questions
| Question | Answer |
|---|---|
| Doesn't this already exist? | Pieces do: nurses, gesture cameras, fixed voice menus, navigation and AR systems. RoboDoc puts imaging, instruments and the count behind one natural-language voice layer on standard MCP tools. |
| Is voice stop safe? | No, so we turned it off. Saying "stop" does nothing; stop is the STOP button or Ctrl+Alt here, and would be a pedal in a real OR. |
| What if it mishears? | A confirmation card before any robot motion, synonyms like "clamp" for hemostat, and the log shows exactly what it understood. |
| Why VoiceOS? | It turns natural speech into the right tool call with the right details, speaks results back, and gives us confirmation cards for free. |
| Where's the statistic from? | Canadian Institute for Health Information, 2016 to 2018, reported by CBC and Global News in 2019. Links in `PITCH_NOTES.md`. |
