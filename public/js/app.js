const chatEl = document.getElementById("chat");
const formEl = document.getElementById("chat-form");
const inputEl = document.getElementById("message-input");
const sendBtn = document.getElementById("send-btn");

function scrollToBottom() {
  chatEl.scrollTop = chatEl.scrollHeight;
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function addMessage(text, role) {
  const isUser = role === "user";
  const wrapper = document.createElement("div");
  wrapper.className = `message message--${isUser ? "user" : "ai"}`;

  wrapper.innerHTML = `
    <div class="message__avatar message__avatar--${isUser ? "user" : "ai"}">${isUser ? "You" : "AI"}</div>
    <div class="message__bubble message__bubble--${isUser ? "user" : "ai"}">
      <p>${escapeHtml(text)}</p>
    </div>
  `;

  chatEl.appendChild(wrapper);
  scrollToBottom();
  return wrapper;
}

function addLoading() {
  const wrapper = document.createElement("div");
  wrapper.className = "message message--ai message--loading";
  wrapper.id = "loading-message";

  wrapper.innerHTML = `
    <div class="message__avatar message__avatar--ai">AI</div>
    <div class="message__bubble message__bubble--ai">
      <span class="dot"></span>
      <span class="dot"></span>
      <span class="dot"></span>
    </div>
  `;

  chatEl.appendChild(wrapper);
  scrollToBottom();
}

function removeLoading() {
  const el = document.getElementById("loading-message");
  if (el) el.remove();
}

function setLoading(isLoading) {
  sendBtn.disabled = isLoading;
  inputEl.disabled = isLoading;
}

async function sendMessage(text) {
  const response = await fetch("/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: text }),
  });

  const data = await response.json();

  if (!response.ok || !data.success) {
    throw new Error(data.error || "Failed to get AI response");
  }

  return data.reply;
}

formEl.addEventListener("submit", async (e) => {
  e.preventDefault();

  const text = inputEl.value.trim();
  if (!text) return;

  addMessage(text, "user");
  inputEl.value = "";
  inputEl.style.height = "auto";

  setLoading(true);
  addLoading();

  try {
    const reply = await sendMessage(text);
    removeLoading();
    addMessage(reply, "ai");
  } catch (err) {
    removeLoading();
    const wrapper = document.createElement("div");
    wrapper.className = "message message--ai";
    wrapper.innerHTML = `
      <div class="message__avatar message__avatar--ai">AI</div>
      <div class="message__bubble message__bubble--error">
        <p>${escapeHtml(err.message)}</p>
      </div>
    `;
    chatEl.appendChild(wrapper);
    scrollToBottom();
  } finally {
    setLoading(false);
    inputEl.focus();
  }
});

inputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    formEl.requestSubmit();
  }
});

inputEl.addEventListener("input", () => {
  inputEl.style.height = "auto";
  inputEl.style.height = Math.min(inputEl.scrollHeight, 120) + "px";
});

inputEl.focus();
