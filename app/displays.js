// Which display SidPilot sees and controls. It is chosen when a request
// starts and stays fixed until that request ends, so coordinates never move
// to another screen in the middle of a task.
const CHOICES = ["primary", "mouse"];
const screenChoice = (value) => (CHOICES.includes(value) ? value : "primary");

const displayAt = (cursor, displays) =>
  cursor
    ? displays.find(
        ({ bounds: b }) =>
          cursor.x >= b.x &&
          cursor.y >= b.y &&
          cursor.x < b.x + b.width &&
          cursor.y < b.y + b.height,
      )
    : undefined;
function pickDisplay({ choice, displays, primary, cursor }) {
  if (screenChoice(choice) === "mouse")
    return displayAt(cursor, displays) || primary;
  return primary;
}

// The chosen display while it's still connected, else the primary one.
function currentDisplay(id, displays, primary) {
  return displays.find((d) => d.id === id) || primary;
}
module.exports = {
  CHOICES,
  screenChoice,
  pickDisplay,
  currentDisplay,
};
