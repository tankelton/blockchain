Circuit Breadboard Simulator — Quick Start

Overview
- Drag parts from the left palette onto the board.
- Wire by choosing the Wire tool and click–dragging between points.
- The bottom shaded bar is the Ground rail (0 V). Connect returns here.
- Probe a node from the dropdown, then Solve DC or Run Transient on the right.

New: Larger Components and Labels
- Components are scaled up for readability, and each pin shows:
  - Above: the net name (e.g., `n3` or 0 for ground)
  - Below: the pin role (e.g., IN1, IN2, A, B, v+, gnd, d/g/s)

Core Parts
- VDC: Fixed DC source (p = positive, n = return)
- VPWM: Square-wave source (like an Arduino pin). Tune Vhi, freq, duty.
- R, C, L: Passive parts. Use a diode across L when switching to absorb flyback.
- NMOS: Low-side switch; g=gate, d=drain, s=source.
- D: Diode; a=anode, k=cathode.

Motor/Actuator-Oriented Parts
- SW (Controlled Switch): p–n path closes when (cp−cn) > Vth. Idealized MOSFET/driver.
- HBRIDGE (Motor Driver): v+, gnd power; IN1/IN2 logic inputs; A/B outputs to the load.
  - IN1 high: A→+V and B→GND (one direction)
  - IN2 high: B→+V and A→GND (reverse)
  - Avoid both high at the same time (shoot-through).
- RL (Series R+L): Simple coil/motor winding model (set R and L).

Example: Arduino + H‑Bridge + Linear Coil
1) Place VDC and set to your supply (e.g., 12 V). Connect VDC negative to the GND rail.
2) Place HBRIDGE. Wire v+ to VDC+, gnd to GND rail.
3) Place RL and wire between HBRIDGE A and B.
4) Place VPWM (5 V). Wire VPWM p to IN1 and VPWM n to GND rail. Leave IN2 low.
5) Add diodes around A/B to v+ and gnd as flyback paths if desired.
6) Choose a probe node (e.g., A) and run Transient. Adjust duty and freq.

Saving/Loading and Collaboration
- Use Export/Import in the right panel to save/load JSON.
- If running via the Flask app with the collab module, you can save to the backend:
  1) Include the adapter in the page: <script src="/static/circuit_collab_adapter.js"></script>
  2) Call: CircuitCollab.save({ id?, name, data: JSON.stringify(project), author? })
  3) Visit /circuit to browse versions.

Tips
- Connect any pin to the Ground rail area to set that node to 0 V.
- Double‑click a component to edit parameters; rotate buttons are in the inspector.
- If nodes don’t connect, zoom in and ensure the wire end snaps to the pin circle.

Limitations
- Idealized models; H‑bridge uses simplified controlled switches.
- For back‑EMF or mechanical dynamics, extend the model or ask to add a motor element.

