-- The ending that turns Time Heist's lens into an exporter of building blocks,
-- for tools/bake_islands.py. The game is not in this repository. In a copy of
-- its scripts/lens/ folder:
--     (sed '/run =====/,$d; s/^local N = 240 /local N = 200 /' island.luau; cat lens_parts.luau) > parts.luau
--     LENS_ROOT=$HOME/time-heist lune run parts.luau list > DIR/list.txt
--     LENS_ROOT=$HOME/time-heist lune run parts.luau greenholm DIR/greenholm.json      (one per id)
local id, out = process.args[1], process.args[2]
if id == "list" then
	local t = {}
	for _, k in Islands.KINDS do table.insert(t, k.id .. "|" .. tostring(k.name)) end
	print(table.concat(t, "\n")) return
end
local parts, why = collect(id, 1)
if not parts then error(why) end
local r = raster(parts)
local list = {}
for _, p in parts do
	local cf, s = p.CFrame, p.Size
	local a = cf:VectorToWorldSpace(rbx.Vector3.new(1, 0, 0))
	local b = cf:VectorToWorldSpace(rbx.Vector3.new(0, 1, 0))
	local c = cf:VectorToWorldSpace(rbx.Vector3.new(0, 0, 1))
	local q, k = cf.Position, p.Color
	local shape = tostring(p.Shape or "")
	local ty = p.ClassName == "WedgePart" and 3 or shape:match("Wedge") and 3 or shape:match("Ball") and 2 or shape:match("Cylinder") and 1 or 0
	table.insert(list, { ty, q.X - r.cx, q.Y, q.Z - r.cz, s.X, s.Y, s.Z, a.X, a.Y, a.Z, b.X, b.Y, b.Z, c.X, c.Y, c.Z,
		math.floor(k.R * 255 + .5), math.floor(k.G * 255 + .5), math.floor(k.B * 255 + .5), p.Transparency, tostring(p.Material), p.Name, p.ClassName, p.CanCollide ~= false and 1 or 0 })
end
fs.writeFile(out, serde.encode("json", { id = id, label = why, span = r.span, n = r.n, step = r.step, grid = r.grid, solid = r.solid, tint = r.tint, parts = list }))
print(id, #list, r.span)
