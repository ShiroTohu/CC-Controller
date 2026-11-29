from app.services.exploration_planner import WorldMap


class RouteWorld(WorldMap):
    """Optimistic bounded search: unknown is provisional, never known-safe."""

    def __init__(self, *args, blocked=(), **kwargs):
        super().__init__(*args, **kwargs)
        self.blocked = set(blocked)

    def known(self, cell):
        return super().get(cell)

    def get(self, cell):
        if cell in self.blocked:
            return "blocked"
        value = self.known(cell)
        return "air" if value is None else value
