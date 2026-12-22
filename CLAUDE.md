# dsp-prod-ratios

Preact + Vite calculator for Dyson Sphere Program. `npm run dev` serves it at http://localhost:5173 (pages: `/`, `/research`, calculator, recipes).

## Game mechanics: this repository is NOT the source of truth

This is just a calculator. The game keeps changing and its rules get updated, so nothing in this repository is final law: not the code, not `src/data`, not the locale files, and not the numbers in this file.

- Check game mechanics (proliferator rules, building power, speeds, recipes, unlocks) online before answering, before changing a rule in the calculator, and before defending a number it gives. Use the wiki (dsp-wiki.com), patch notes and forums, and cite the sources. Prefer recent ones, since older posts may describe an earlier version.
- When the game and the calculator disagree, trust what the user sees in the game and treat the calculator as wrong until shown otherwise.
- Do not present something read from this repository's code or data as how the game works. If it could not be confirmed online, say so plainly.

## Reading DSP blueprints

The user's blueprints live in the Proton prefix:

```
~/.local/share/Steam/steamapps/compatdata/1366540/pfx/drive_c/users/steamuser/Documents/Dyson Sphere Program/Blueprint/*.txt
```

No public parser handles the current format (game 0.10.35, building marker `-102`). The layout below was reverse-engineered in December 2026 from `Fire Ice Buffered.txt` and checked against all 2,191 records.

### Text wrapper

```
BLUEPRINT:<a>,<layout>,<icon0..icon4>,<time .NET ticks>,<game version>,<short desc url-encoded>,<desc>,,,"<base64>"<hash>
```

The part between the quotes is base64 of gzip of the binary below. The trailing hash only matters for writing blueprints, not reading them.

### Binary (little-endian)

Header:
- 7 × int32: version (2), cursorOffsetX, cursorOffsetY, cursorTargetArea, dragBoxSizeX, dragBoxSizeY, primaryAreaIdx
- int8 area count, then 14 bytes per area (int8 index, int8 parent, int16 × 6)
- int32 building count

Each building record:
| Field | Type |
|---|---|
| marker | int32 `-102` |
| index | int32 (sequential from 0) |
| itemId | int16 |
| modelIndex | int16 |
| areaIndex | int8 |
| pose | float32 × N (see below) |
| tempOutputObjIdx, tempInputObjIdx | int32 × 2 (-1 = none) |
| outputToSlot, inputFromSlot, outputFromSlot, inputToSlot | int8 × 4 |
| unknown | int16 |
| recipeId | int16 |
| filterId | int16 |
| parameter count | int16 |
| parameters | int32 × count |
| trailing | usually 4 bytes, sometimes more (meaning unknown) |

Pose float count depends on the building type, so the format is not self-describing:
- Sorters (2011–2014): 12 floats (x, y, z, yaw, tilt, pitch for each end)
- Belts (2001–2003): 5 floats (x, y, z, yaw, tilt)
- Everything else: 4 floats (x, y, z, yaw)

Because of the unknown trailing bytes, don't walk the records one after another. Find each one by scanning for the `-102` marker followed by the next expected index.

### Parser

```python
import base64, gzip, re, struct

def decode(path):
    s = open(path).read().strip()
    head, rest = s.split('"', 1)
    return head, gzip.decompress(base64.b64decode(rest.rsplit('"', 1)[0]))

def records(b):
    starts = []
    for m in re.finditer(re.escape(struct.pack('<i', -102)), b):
        p = m.start()
        if struct.unpack_from('<i', b, p + 4)[0] == len(starts):
            starts.append(p)
    starts.append(len(b))
    for p, e in zip(starts, starts[1:]):
        idx, item, model, area = struct.unpack_from('<ihhb', b, p + 4)
        nf = 12 if 2011 <= item <= 2014 else 5 if 2001 <= item <= 2003 else 4
        o = p + 13 + 4 * nf
        out_obj, in_obj = struct.unpack_from('<ii', b, o); o += 8
        o += 4  # slots
        _, recipe, filt, npar = struct.unpack_from('<hhhh', b, o); o += 8
        params = struct.unpack_from('<%di' % npar, b, o)
        yield dict(idx=idx, item=item, recipe=recipe, filter=filt, params=params)
```

Run Python on blueprint files with `python3 -I`, since they are external data.

### Station parameters (ILS 2104, 2048 params)

- Slots: 6 ints each starting at 0: itemId, local logic, remote logic (1 = supply, 2 = demand), max count, …
- `[320]` max charging power in J per tick (×60 = W). For example, 1,000,000 = 60 MW. The slider range is 30–300 MW.
- `[321]` drone range (cos × 1e8), `[322]` vessel range, `[323]` warpers enabled, `[324]` warp distance, `[325]` include orbital collectors, `[326]` drone minimum load %, `[327]` vessel minimum load %

Other parameter counts seen: Depot Mk.II = 110, Storage Tank = 2, assembler-type buildings = 1 (likely the proliferator mode).

### Item IDs seen

2001–2003 Belt Mk.I–III · 2011–2013 Sorter Mk.I–III · 2014 Pile Sorter · 2040 Automatic Piler · 2101/2102 Depot Mk.I/II · 2103 PLS · 2104 ILS · 2106 Storage Tank · 2201 Tesla Tower · 2313 Spray Coater · 2317 Quantum Chemical Plant · 1011 Fire Ice · 1120 Hydrogen · 1123 Graphene · 1143 Proliferator Mk.III · 1210 Space Warper. Recipe 32 = Graphene (from Fire Ice).

### Power estimates

Work draw per building (dsp-wiki, December 2026):
- Quantum Chemical Plant: 2.16 MW
- Assembling Machine Mk.III (2305): 1.08 MW
- Arc Smelter (2302): 360 kW
- Sorter Mk.III: 72 kW
- Pile Sorter: 144 kW
- Automatic Piler: 144 kW
- Spray Coater: 90 kW
- ILS charging: as configured in `[320]`; PLS maximum is 60 MW

Belts, depots, tanks and Tesla towers draw nothing.

Proliferator raises a production building's power: Mk.III +150% (Mk.I +30%, Mk.II +70%). Sorters idle at about 9 kW, so summing full work draw gives a ceiling, not typical use. Report the total both with and without station charging.
