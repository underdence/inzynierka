export const formatTime = (ms) => {
  const seconds = Math.floor(Math.max(0, ms) / 1000);

  return [
    String(Math.floor(seconds / 60)).padStart(2, "0"),
    String(seconds % 60).padStart(2, "0"),
  ].join(":");
};
