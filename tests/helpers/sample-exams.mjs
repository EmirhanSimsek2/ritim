// A state with a filled exam list (a new account starts without exams).
import { demoExams } from '../../src/lib/demo-exams.ts';
import { initialState } from '../../src/lib/model.ts';

export const sampleExams = demoExams;
export const stateWithExams = () => ({ ...initialState(), exams: demoExams() });
