# How the RoboDoc arm would work in real life

The 3D arm in the demo is a stand-in for a real one. The software is already split so that a real arm could be plugged in without changing VoiceOS, the MCP tools or the bridge server. This doc explains how.

## 1. Has this been done before?

Yes. "Robotic scrub nurses" are an active research area, but none are in routine clinical use yet.

- **Gestonurse (Purdue).** A robot arm that hands surgical instruments to the surgeon. The surgeon picks the instrument with hand gestures, read by a Kinect depth camera, and reported accuracy was about 95% in trials. ([source](https://www.springermedicine.com/gestonurse-a-robotic-surgical-nurse-for-handling-surgical-instru/21860572))
- **Voice-controlled cobot scrub nurse (2021).** Almost exactly our idea: voice commands drive a collaborative robot arm that passes instruments. ([source](https://link.springer.com/article/10.1007/s00464-021-08569-w))
- **Gripper research.** Robotic scrub nurse patents prefer an electromagnet, because switching it off releases the instrument into the surgeon's hand. Newer work uses soft "granular jamming" grippers that can hold any shape, though they struggle with very flat instruments. ([patent](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/7164968), [jamming gripper](https://doaj.org/article/894e5db54d224111ab39206154c50e8f))
- **Handover by tug.** One 2023 laparoscopic design releases the instrument when the surgeon pulls on it past a set force, the way a human scrub nurse lets go. ([source](https://link.springer.com/10.1007/s11548-023-02892-4), [gripper](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10491531/))
- **Commercial, closest relative: Moon Surgical Maestro.** It's FDA-cleared and has treated over 1,100 patients, but it holds and positions laparoscopic instruments rather than passing them. Its force-sensing arms unlock when the surgeon pushes and hold steady when released. ([MassDevice](https://www.massdevice.com/moon-surgical-maestro-physical-ai-platform/), [Fierce Biotech](https://www.fiercebiotech.com/medtech/moons-maestro-surgical-platform-reaches-stars-ai-additions))

**Our angle:** the research shows the arm and the handoff can work, and Maestro shows hospitals accept robot assistants at the table. What's missing is a natural interface plus instrument tracking. Voice is that interface, and the instrument count and audit log are the safety argument.

## 2. Which real arm could we use?

All three of these can be driven from Python, which talks to our bridge server easily.

| Arm | Price (approx., check before buying) | Why | Good for |
|---|---|---|---|
| **Hugging Face SO-101** | ~$100–$500 depending on kit and assembly ([TechCrunch](https://techcrunch.com/2025/04/28/hugging-face-releases-a-3d-printed-robotic-arm-starting-at-100), [Seeed](https://www.seeedstudio.com/SO-ARM-101-Assembled-Kit-Pro-p-6691.html)) | Open source, 3D-printable, 6 axes, controlled through the LeRobot Python library. Can also learn the pick-up motion from demonstrations | A tabletop prototype with real (light) instruments. The cheapest way to make the demo physical |
| **UFACTORY Lite 6** | ~$3,000–$4,400 with gripper ([RobotShop](https://www.robotshop.com/products/ufactory-6-axis-robot-arm-lite-6-kit), [Knox Labs](https://www.knoxlabs.com/products/ufactory-lite-6-collaborative-robot-arm)) | A real collaborative arm with collision detection and an official Python SDK (`pip install xarm-python-sdk`, [PyPI](https://pypi.org/project/xarm-python-sdk/1.15.3/)) | A believable lab prototype that's safe-ish to stand next to |
| **UFACTORY xArm 6 / Universal Robots UR3e / Kinova Gen3** | Five figures | Industry-grade collaborative arms with force sensing and ROS support, used in research labs | A clinical research version (needs a medical-grade safety review) |

**Recommendation:** an SO-101 for a hackathon follow-up, and a Lite 6 if a lab or sponsor wants a proper prototype.

## 3. How it plugs into what we built

Today the browser animates the arm and tells the server when it's done. In real life, a small **robot driver** program does that job instead, and the 3D scene becomes a live "digital twin" of the arm.

```
Surgeon's voice
   │
VoiceOS ──MCP──▶ mcp/index.js ──POST /api/command──▶ Bridge server (state, task lifecycle, audit log)
                                                         │ SSE: state                ▲
                                   ┌─────────────────────┴──────────┐                │ POST /api/robot/complete
                                   ▼                                ▼                │
                         Browser (3D twin + viewer)        robot-driver (Python) ───────┘
                                                                    │ SDK (USB / Ethernet)
                                                                    ▼
                                                               Real arm + gripper
```

What stays the same:
- **VoiceOS, MCP tools, the command API and state shape.** The real arm is just a different listener on the same state stream.
- **The named poses.** The demo already moves between `home`, `above_slot_N`, `grip_slot_N` and `handoff`, with no inverse kinematics. A real arm can work the same way. You "teach" each pose once by moving the arm by hand into place and recording its joint angles. The task becomes a fixed sequence of recorded poses, which is simple, predictable and easy to certify.
- **The task lifecycle.** A new `currentTask` starts the sequence. When the arm finishes, it POSTs `/api/robot/complete`. One change for real hardware: the demo server *auto-completes* a task after 6 seconds so voice never hangs. With a real arm, a timeout should instead mark the task as failed and recount the tray, never assume the instrument arrived.

What changes:
- **The driver owns `/api/robot/complete`**, not the browser. The browser only animates to match.
- **Joint angles come from the real arm.** The driver can publish the arm's actual joint angles, so the 3D twin shows where the arm really is rather than where we think it is.

Sketch of the driver (the Lite 6 SDK calls are from UFACTORY's Python SDK; check names against its docs):

```python
from xarm.wrapper import XArmAPI
import json, requests, sseclient

POSES = json.load(open("poses.json"))   # taught once: {"home": [...6 angles], "above_slot_0": [...], ...}
arm = XArmAPI("192.168.1.185")
arm.motion_enable(True); arm.set_mode(0); arm.set_state(0)

def go(name): arm.set_servo_angle(angle=POSES[name], speed=40, wait=True)

def hand(slot):
    go("home"); go(f"above_slot_{slot}"); go(f"grip_slot_{slot}")
    arm.close_lite6_gripper()          # or switch the electromagnet on
    go(f"above_slot_{slot}"); go("handoff")
    # wait for the surgeon's tug (force/torque reading over a threshold), then:
    arm.open_lite6_gripper()

last = None
for ev in sseclient.SSEClient("http://localhost:3000/api/events"):
    if ev.event != "state": continue
    s = json.loads(ev.data)
    if s["robot"]["status"] == "stopped": arm.emergency_stop(); continue
    t = s["robot"]["currentTask"]
    if t and t["id"] != last:
        last = t["id"]
        slot = s["instruments"][t["instrument"]]["slot"]
        hand(slot) if t["action"] == "hand" else ...   # return() mirrors hand()
        requests.post("http://localhost:3000/api/robot/complete", json={"taskId": t["id"]})
```

## 4. The hard parts in a real OR

| Problem | How it's handled |
|---|---|
| **Gripping surgical steel** | An electromagnet works for the magnetic (martensitic) stainless used in many clamps and scissors, but not all instruments are magnetic. A soft-jaw or jamming gripper handles the rest. Instruments in the research above are picked at their balance point so they don't swing |
| **Knowing the instrument is really there** | A camera over the tray checks each slot before and after a pick. This is also what makes the **instrument count** trustworthy, and retained instruments are a "never event" |
| **Handing to a person** | Slow, short final approach to a fixed handoff point, and release only on the surgeon's tug (a force threshold), never on a timer |
| **Stopping** | A physical e-stop button and a foot pedal wired directly to the arm controller. Voice "stop" goes through an AI agent and can take a second or more, so it's a convenience, never the safety path. The demo's red STOP button already bypasses voice |
| **Collisions** | Collaborative arms detect collisions and stop. On top of that, cap the speed near the table and keep the arm out of a no-go zone over the patient |
| **Sterility** | Sterile drapes over the arm (standard for surgical robots) and an autoclavable gripper tip |
| **Regulation** | A real device needs a medical-device process (FDA 510(k) or De Novo in the US), with a risk analysis built around the stop and handoff behavior |

## 5. Path from demo to device

1. **Hackathon (done):** voice → MCP → state → 3D twin, with the task lifecycle and audit log.
2. **Tabletop prototype (weeks):** SO-101 + magnet gripper + taught poses + the `robot-driver` above. Plastic or light real instruments. Same voice commands.
3. **Lab prototype (months):** Lite 6 or xArm 6, a tray camera for counting, tug-to-release, a hardware e-stop, and the 3D twin driven by real joint angles.
4. **Clinical research:** a medical-grade cobot, drapes, a formal risk analysis and simulated-OR trials, like the Gestonurse studies.

**Pitch line:** "The robot in our demo is a digital twin. Every command already flows through standard MCP tools and a state server, so swapping in a real arm is one Python driver that listens to the same stream. Researchers have already shown robot arms can pass instruments. What they've been missing is a hands-free way to ask for them and a count you can trust."
