// A counter that changes whenever the undo history changes (a new step, undo, redo, or the history being cleared).
// Controls that group several inputs into one undo step use it to notice that something else happened in between.
let gen = 0;
export const bumpHistory = (): void => { gen++; };
export const historyGen = (): number => gen;
