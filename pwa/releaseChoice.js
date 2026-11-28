// Поколение увеличивается только для обязательного выпуска и сохраняется
// у следующих обычных версий, даже если пользователь пропустил несколько.
export function chooseRelease(choice, available, mode) {
  if (!choice) return { current: available };
  if (available.built <= choice.current.built) return choice;
  if (mode === 'manual' || (mode === 'entry' && available.generation > choice.current.generation)) {
    return { current: available, previous: choice.current };
  }
  return choice;
}
