-- The same durable two-phase journal, with separate disk identity/reservation
-- and a strictly non-digging, inert-block-only placement executor.
local building = {}
local allowed = {}
for _, name in ipairs({
    "stone", "cobblestone", "deepslate", "cobbled_deepslate", "granite", "diorite",
    "andesite", "tuff", "calcite", "dirt", "coarse_dirt", "bricks", "stone_bricks",
    "mossy_stone_bricks", "cracked_stone_bricks", "glass", "obsidian", "netherrack",
    "blackstone", "basalt", "end_stone", "sandstone", "red_sandstone", "smooth_stone", "quartz_block",
}) do allowed["minecraft:" .. name] = true end
for _, wood in ipairs({"oak", "spruce", "birch", "jungle", "acacia", "dark_oak",
    "mangrove", "cherry", "bamboo", "crimson", "warped"}) do
    allowed["minecraft:" .. wood .. "_planks"] = true
end
for _, color in ipairs({"white", "orange", "magenta", "light_blue", "yellow", "lime",
    "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"}) do
    for _, material in ipairs({"wool", "concrete", "terracotta", "stained_glass"}) do
        allowed["minecraft:" .. color .. "_" .. material] = true
    end
end
function building.new(options)
    options.build, options.build_types = true, allowed
    return require("controller/mining").new(options)
end
return building
