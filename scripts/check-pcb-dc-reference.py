
"""Check the PCB profiler's JSON audit with independently assembled P1 elements."""
import argparse
import json
import re
import zipfile

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve


def solve_reference(case):
    mesh = case["mesh"]
    xyz = np.asarray(mesh["points"], dtype=float).reshape(-1, 3)
    # Compute actual P1 basis gradients from exported coordinates.
    elements = np.asarray(mesh["triangles"], dtype=int).reshape(-1, 3)
    v = xyz[elements, :2] * 1e-3  # mm to m
    x, y = v[:, :, 0], v[:, :, 1]
    twice_area = (x[:, 1] - x[:, 0]) * (y[:, 2] - y[:, 0]) - (x[:, 2] - x[:, 0]) * (y[:, 1] - y[:, 0])
    if np.any(twice_area == 0):
        raise ValueError("Degenerate exported copper element")
    b = y[:, [1, 2, 0]] - y[:, [2, 0, 1]]
    c = x[:, [2, 0, 1]] - x[:, [1, 2, 0]]
    sigma = 5.8e7
    sheet = sigma * case["copperMicrons"] * 1e-6
    matrices = sheet * (b[:, :, None] * b[:, None, :] + c[:, :, None] * c[:, None, :])
    matrices /= 2 * np.abs(twice_area)[:, None, None]

    barrels = case["vias"] + case["platedHoles"]
    conductances = np.asarray([r["conductance"] for r in barrels])
    edges = np.asarray([[r["topNode"], r["bottomNode"]] for r in barrels], dtype=int).reshape(-1, 2)
    rows = np.concatenate([np.repeat(elements, 3, axis=1).ravel(), np.repeat(edges, 2, axis=1).ravel()])
    cols = np.concatenate([np.tile(elements, (1, 3)).ravel(), np.tile(edges, (1, 2)).ravel()])
    values = np.concatenate([matrices.ravel(), (conductances[:, None] * [1, -1, -1, 1]).ravel()])
    dof = np.asarray(mesh.get("equations", np.arange(len(xyz))), dtype=int)
    n_equations = int(dof.max()) + 1
    if dof.shape != (len(xyz),) or dof.min() < 0 or n_equations > len(xyz):
        raise ValueError("Invalid equipotential node map")
    system = coo_matrix((values, (dof[rows], dof[cols])), shape=(n_equations, n_equations)).tocsr()

    source, sink = dof[mesh["source"]], dof[mesh["sink"]]
    free = np.arange(n_equations) != sink
    rhs = np.zeros(n_equations)
    rhs[source] = case["current"]
    electrical_volts = np.zeros(n_equations)
    electrical_volts[free] = spsolve(system[free][:, free], rhs[free])
    volts = electrical_volts[dof]
    currents = conductances * (volts[edges[:, 0]] - volts[edges[:, 1]])
    loss = electrical_volts @ (system @ electrical_volts)
    outcome = {
        "nodes": len(xyz),
        "elements": len(elements),
        "reference_drop_V": electrical_volts[source],
        "reference_loss_W": loss,
        "max_node_voltage_difference_V": float(np.max(np.abs(volts - mesh["voltage"]))),
        "max_barrel_current_difference_A": float(np.max(np.abs(currents - [r["amps"] for r in barrels]), initial=0)),
        "sink_current_A": float((system @ electrical_volts)[sink]),
    }
    assert np.isclose(electrical_volts[source], case["drop"], rtol=1e-5, atol=1e-8)
    assert np.isclose(loss, case["power"], rtol=1e-5, atol=1e-8)
    assert outcome["max_barrel_current_difference_A"] < 1e-5
    assert np.isclose(outcome["sink_current_A"], -case["current"], atol=1e-8)
    return xyz, outcome


def review_probe_pads(zip_path, case, xyz):
    """Look for actively meshed nodes within identifiable pad interiors."""
    with zipfile.ZipFile(zip_path) as package:
        raw = json.loads(package.read("FlyingProbeTesting.json"))
    assert raw["lengthUnit"] == "mil"
    pins = raw["pins"]
    matches, conflicts = set(), set()
    for row in pins["rows"]:
        p = dict(zip(pins["fields"], row))
        name, net = p["PIN_NAME"], p["NET_NAME"]
        if not net or name.startswith("PAD") or p["LAYER"] not in ("T", "B"):
            continue
        radii = 0.0254 * np.array([p["PAD_SIZEX"], p["PAD_SIZEY"]]) / 2
        if np.any(radii <= 0):
            continue
        center = 0.0254 * np.array([p["PIN_X"], p["PIN_Y"]])
        coords = xyz[xyz[:, 2] == (0 if p["LAYER"] == "T" else 1), :2] - center
        if p["PIN_TYPE"] == "DIP":
            radius = np.linalg.norm(coords, axis=1)
            inner = p["HOLE_SIZE"] * 0.0254 / 2 + 0.025
            inside = (radius > inner) & (radius < min(radii) - 0.03)
        else:
            # Use a central disk that fits inside the land regardless of its rotation.
            inside = np.linalg.norm(coords, axis=1) < min(radii) * 0.5
        if np.any(inside):
            (matches if net == case["net"] else conflicts).add((name, p["LAYER"], net))
    return {"matching_pad_landmarks": sorted(matches), "conflicting_pad_landmarks": sorted(conflicts)}


def verify_drill_conductances(zip_path, case):
    drills = {}
    with zipfile.ZipFile(zip_path) as package:
        for via, name in ((False, "Drill_PTH_Through.DRL"), (True, "Drill_PTH_Through_Via.DRL")):
            drill = package.read(name).decode("ascii")
            assert re.search(r"^METRIC", drill, re.MULTILINE)
            diameters = {}
            selected = None
            for line in drill.splitlines():
                tool = re.fullmatch(r"T(\d+)(?:C([\d.]+))?", line.strip())
                if tool:
                    selected = int(tool[1])
                    if tool[2]:
                        diameters[selected] = float(tool[2])
                hit = re.fullmatch(r"X(-?[\d.]+)Y(-?[\d.]+)", line.strip())
                if hit:
                    drills[via, float(hit[1]), float(hit[2])] = diameters[selected]
    wall = case["barrelMicrons"] * 1e-3
    errors = []
    for via, barrels in ((True, case["vias"]), (False, case["platedHoles"])):
        for barrel in barrels:
            x, y = barrel["position"]
            diameter = drills[via, x, y]
            value = 5.8e7 * np.pi * ((diameter / 2 + wall) ** 2 - (diameter / 2) ** 2) * 1e-3 / case["thickness"]
            errors.append(abs(value - barrel["conductance"]))
    assert max(errors, default=0) < 1e-8
    return {"barrels_matched_to_excellon": len(errors), "max_conductance_difference_S": max(errors, default=0)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audit")
    parser.add_argument("--gerber-zip")
    args = parser.parse_args()
    with open(args.audit, encoding="utf-8") as source:
        case = json.load(source)
    xyz, result = solve_reference(case)
    if args.gerber_zip:
        result.update(review_probe_pads(args.gerber_zip, case, xyz))
        result.update(verify_drill_conductances(args.gerber_zip, case))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
