/**
 * Reusable Add Assignment form component.
 * Renders fields for Subject, Title, Due Date (YYYY-MM-DD, no past dates),
 * and Difficulty Level (integer 1-5, matching the Java backend), validates
 * before submit, and invokes onCreate with a backend-ready payload.
 *
 * The Java backend expects POST /api/assignments with
 *   { subject, title, dueDate, difficultyLevel }
 * and calculates the priority score itself.
 */

export const DIFFICULTY_MIN = 1;
export const DIFFICULTY_MAX = 5;

const DIFFICULTY_OPTIONS = [
  { value: "1", label: "1 – Very Easy" },
  { value: "2", label: "2 – Easy" },
  { value: "3", label: "3 – Moderate" },
  { value: "4", label: "4 – Hard" },
  { value: "5", label: "5 – Challenging" },
];

/**
 * Build the request body for the Java backend.
 * `dueDate` / `difficultyLevel` are the fields the backend reads. The
 * snake_case twins (`due_date`, `difficulty_level`) are included only so a
 * JarvisApiService that maps from the older snake_case shape keeps working.
 */
export function toBackendPayload({ subject, title, due_date, difficulty_level }) {
  const difficultyLevel = Number(difficulty_level);
  return {
    subject,
    title,
    dueDate: due_date,
    difficultyLevel,
    due_date,
    difficulty_level: difficultyLevel,
  };
}

export function isValidIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function validateAssignmentFormValues(values, todayIso) {
  const errors = {};
  const subject = String(values.subject ?? "").trim();
  const title = String(values.title ?? "").trim();
  const dueDate = String(values.due_date ?? "").trim();
  const difficultyRaw = String(values.difficulty_level ?? "").trim();

  if (!subject) {
    errors.subject = "Subject is required.";
  }

  if (!title) {
    errors.title = "Title is required.";
  }

  if (!dueDate) {
    errors.due_date = "Due Date is required.";
  } else if (!isValidIsoDate(dueDate)) {
    errors.due_date = "Due Date must be a valid YYYY-MM-DD date.";
  } else if (dueDate < todayIso) {
    errors.due_date = `Due Date cannot be before today (${todayIso}).`;
  }

  const difficultyNum = Number(difficultyRaw);
  if (!difficultyRaw) {
    errors.difficulty_level = `Please select a Difficulty Level (${DIFFICULTY_MIN} – ${DIFFICULTY_MAX}).`;
  } else if (
    !Number.isInteger(difficultyNum) ||
    difficultyNum < DIFFICULTY_MIN ||
    difficultyNum > DIFFICULTY_MAX
  ) {
    errors.difficulty_level = `Difficulty Level must be between ${DIFFICULTY_MIN} and ${DIFFICULTY_MAX}.`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    data: toBackendPayload({
      subject,
      title,
      due_date: dueDate,
      difficulty_level: difficultyNum,
    }),
  };
}

export function mountAddAssignmentForm(container, { getTodayIsoDate, onCreate, onError }) {
  if (!container) {
    throw new Error("AddAssignmentForm container element was not found.");
  }

  const today = getTodayIsoDate();

  container.innerHTML = `
    <p class="add-form-subtitle">Pick a difficulty from 1 to 5. JARVIS works out the priority score from it and the due date.</p>
    <form id="addAssignmentForm" class="add-form" novalidate>
      <div class="add-form-grid">
        <div class="field-group" data-field="subject">
          <label class="field" for="formSubject">
            <span>Subject *</span>
            <input id="formSubject" name="subject" type="text" placeholder="e.g. Distributed Systems" autocomplete="off" required>
          </label>
          <span class="field-error" id="err-subject" role="alert"></span>
        </div>

        <div class="field-group" data-field="title">
          <label class="field" for="formTitle">
            <span>Title *</span>
            <input id="formTitle" name="title" type="text" placeholder="e.g. Raft Consensus Lab" autocomplete="off" required>
          </label>
          <span class="field-error" id="err-title" role="alert"></span>
        </div>

        <div class="field-group" data-field="due_date">
          <label class="field" for="formDueDate">
            <span>Due Date *</span>
            <input id="formDueDate" name="due_date" type="date" min="${today}" required>
          </label>
          <span class="field-error" id="err-due_date" role="alert"></span>
        </div>

        <div class="field-group" data-field="difficulty_level">
          <label class="field" for="formDifficulty">
            <span>Difficulty Level (${DIFFICULTY_MIN}–${DIFFICULTY_MAX}) *</span>
            <select id="formDifficulty" name="difficulty_level" required>
              <option value="">Select level (${DIFFICULTY_MIN}–${DIFFICULTY_MAX})</option>
              ${DIFFICULTY_OPTIONS.map((opt) => `<option value="${opt.value}">${opt.label}</option>`).join("")}
            </select>
          </label>
          <span class="field-error" id="err-difficulty_level" role="alert"></span>
        </div>

        <div class="add-form-submit">
          <button id="addFormSubmitBtn" class="btn btn-primary" type="submit">Add assignment</button>
          <button id="addFormResetBtn" class="btn btn-quiet" type="button">Clear</button>
        </div>
      </div>
    </form>
  `;

  const form = container.querySelector("#addAssignmentForm");
  const subjectInput = container.querySelector("#formSubject");
  const titleInput = container.querySelector("#formTitle");
  const dueDateInput = container.querySelector("#formDueDate");
  const difficultySelect = container.querySelector("#formDifficulty");
  const submitBtn = container.querySelector("#addFormSubmitBtn");
  const resetBtn = container.querySelector("#addFormResetBtn");
  const submitLabel = submitBtn.textContent; // restore the original label after submit

  const fieldInputs = {
    subject: subjectInput,
    title: titleInput,
    due_date: dueDateInput,
    difficulty_level: difficultySelect,
  };

  // Keep the date picker's min equal to today (also covers a page left open past midnight).
  function syncMinDate() {
    dueDateInput.min = getTodayIsoDate();
  }

  function clearFieldError(name) {
    const group = container.querySelector(`.field-group[data-field="${name}"]`);
    const errEl = container.querySelector(`#err-${name}`);
    const input = fieldInputs[name];
    if (group) group.classList.remove("has-error");
    if (errEl) errEl.textContent = "";
    if (input) input.removeAttribute("aria-invalid");
  }

  function clearAllErrors() {
    Object.keys(fieldInputs).forEach(clearFieldError);
  }

  function applyErrors(errors) {
    clearAllErrors();
    let firstInvalid = null;
    for (const [name, msg] of Object.entries(errors)) {
      const group = container.querySelector(`.field-group[data-field="${name}"]`);
      const errEl = container.querySelector(`#err-${name}`);
      const input = fieldInputs[name];
      if (group) group.classList.add("has-error");
      if (errEl) errEl.textContent = msg;
      if (input) {
        input.setAttribute("aria-invalid", "true");
        if (!firstInvalid) firstInvalid = input;
      }
    }
    if (firstInvalid) firstInvalid.focus();
  }

  Object.entries(fieldInputs).forEach(([name, input]) => {
    const evt = input.tagName === "SELECT" || input.type === "date" ? "change" : "input";
    input.addEventListener(evt, () => {
      syncMinDate();
      clearFieldError(name);
    });
  });

  // Typed or pasted past dates are rejected immediately, not only on submit.
  dueDateInput.addEventListener("change", () => {
    const value = dueDateInput.value;
    if (value && value < getTodayIsoDate()) {
      applyErrors({ due_date: `Due Date cannot be before today (${getTodayIsoDate()}).` });
    }
  });

  resetBtn.addEventListener("click", () => {
    form.reset();
    syncMinDate();
    clearAllErrors();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    syncMinDate();

    const currentToday = getTodayIsoDate();
    const result = validateAssignmentFormValues(
      {
        subject: subjectInput.value,
        title: titleInput.value,
        due_date: dueDateInput.value,
        difficulty_level: difficultySelect.value,
      },
      currentToday
    );

    if (!result.valid) {
      applyErrors(result.errors);
      if (onError) {
        onError("Please fix the highlighted fields before submitting.");
      }
      return;
    }

    clearAllErrors();
    submitBtn.disabled = true;
    submitBtn.textContent = "Adding...";

    try {
      await onCreate(result.data);
      form.reset();
      syncMinDate();
    } catch (err) {
      if (onError) {
        onError(err.message || "Could not add assignment.");
      }
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = submitLabel;
    }
  });

  return {
    focus() {
      syncMinDate();
      subjectInput.focus({ preventScroll: true });
    },
    syncMinDate,
  };
}
