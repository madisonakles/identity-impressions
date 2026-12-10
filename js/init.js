import { config } from "./config.js";

if (config.DEBUG_LOGS || config.DEBUG_SAVE || config.DEBUG_QUICK) {
  console.warn("DEBUG MODE ENABLED");
}

// Retain the completion flag used by main.js.
let complete = false;

export function setComplete(value) {
  complete = value;
}

// One unique filename per study session.
const sessionId = globalThis.crypto?.randomUUID?.() ??
  (Math.random().toString(36).slice(2) + Date.now().toString(36));

const filename = `${sessionId}_data.csv`;

const params = new URLSearchParams(window.location.search);
const sonaId = params.get("id") || params.get("sona_id") || null;
const testSession = params.get("test") === "1";

// Send the completed CSV to DataPipe.
async function saveData(csv, retry) {
  const response = await fetch("https://pipe.jspsych.org/api/data/", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      experimentID: config.DATAPIPE_EXPERIMENT_ID,
      filename,
      data: csv
    })
  });

  const result = await response.json();

  // Stored, or safely accepted into DataPipe's upload queue.
  if ([201, 202].includes(response.status) && !result.error) {
    return;
  }

  // Every retry uses the same unique filename and unchanged CSV.
  // The previous attempt may have saved successfully even if its
  // acknowledgement did not reach the participant's browser.
  if (
    retry &&
    response.status === 400 &&
    result.error === "FILE_EXISTS"
  ) {
    return;
  }

  throw new Error(
    result.error || `Data upload failed: HTTP ${response.status}`
  );
}

function redirectAfterSave() {
  // Test sessions stay on the confirmation screen.
  if (testSession || !config.COMPLETION_LINK?.trim()) {
    return;
  }

  try {
    const url = new URL(config.COMPLETION_LINK);

    // Fill the participant's SONA survey code into its completion URL.
    if (url.pathname.endsWith("webstudy_credit.aspx")) {
      if (!/^\d+$/.test(sonaId || "")) return;

      url.searchParams.set("survey_code", sonaId);
    }

    setTimeout(() => {
      window.location.assign(url.href);
    }, 2000);
  } catch (error) {
    console.error("Check COMPLETION_LINK in config.js.", error);
  }
}

// main.js continues to use this exported jsPsych instance.
export const jsPsych = initJsPsych({
  on_finish: async function () {
    const display = jsPsych.getDisplayElement();

    // Preserve the existing rule: declined consent is not uploaded.
    if (
      jsPsych.data.get()
        .filter({ consent_given: false })
        .count() > 0
    ) {
      display.innerHTML = "<p>Thank you for your time.</p>";
      return;
    }

   if (!complete) {
  const failureLink = config.FAILURE_LINK?.trim();
  const shouldRedirect = Boolean(failureLink) && !testSession;

  display.innerHTML = `
    <p>Sorry, you are not eligible for the study.</p>
    ${
      shouldRedirect
        ? "<p>You will be redirected shortly.</p>"
        : ""
    }
  `;

  if (shouldRedirect) {
    setTimeout(() => {
      window.location.assign(failureLink);
    }, 2000);
  }

  return;
}

    jsPsych.data.addProperties({
      study_completed: true
    });

    // Optional local-only saving when explicitly enabled.
    if (config.DEBUG_SAVE) {
      jsPsych.data.get().localSave("csv", filename);

      display.innerHTML =
        "<p>Local test complete. A CSV has been downloaded.</p>";
      return;
    }

    // Keep exactly the same data for any upload retries.
    const csv = jsPsych.data.get().csv();

    let attempts = 0;
    let saving = false;

    const upload = async () => {
      if (saving) return;

      saving = true;
      const retry = attempts++ > 0;

      display.innerHTML =
        "<p>Sending your responses. Please keep this page open.</p>";

      try {
        await saveData(csv, retry);

        display.innerHTML =
          "<p>Your responses have been received. Thank you for taking part.</p>";

        redirectAfterSave();
      } catch (error) {
        console.error("DataPipe upload failed:", error);

        display.innerHTML = `
          <p>
            We could not send your responses yet.
            Please keep this page open and try again.
          </p>

          <button type="button" id="retry-save">
            Try again
          </button>

          <p>
            If the problem continues, please contact the researcher.
          </p>
        `;

        display.querySelector("#retry-save")
          .addEventListener("click", upload);
      } finally {
        saving = false;
      }
    };

    await upload();
  }
});

// These fields are included in the saved dataset.
jsPsych.data.addProperties({
  session_id: sessionId,
  sona_survey_code: sonaId,
  test_session: testSession,
  study_completed: false
});
