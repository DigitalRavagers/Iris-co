/* IRIS & CO - Gemini API Chatbot Integration */

const GeminiChatbot = {
  apiKey: 'f4340f264e6085f13bed83ba64f1fcf3',
  apiEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:generateContent',
  isOpen: false,
  messages: [],
  
  // Brand context for training
  brandContext: `
You are an AI shopping assistant for IRIS & CO, a premium global kaftan brand that creates revolutionary adjustable kaftans for modern women.

BRAND CORE:
- Mission: Solve the problem of clothes that don't adapt to women's changing bodies and moods throughout the day
- Revolutionary USP: Intelligent built-in belt system that allows one kaftan to have three fits (tight/form-fitting, moderate/comfortable, loose/flowing)
- Brand Voice: Empowering, Authentic, Inclusive, Contemporary, Supportive
- Primary Message: "Embrace Your Power, Celebrate Your Curves"
- Supporting Messages:
  * "Your body changes - your clothes should too"
  * "One kaftan that adapts to your every mood and moment"
  * "From boardroom to brunch, one kaftan adapts to your day"
  * "Feel confident in your skin, comfortable in your clothes"

FOUNDER: Nancy John - Created IRIS & CO after experiencing frustration with traditional clothing that doesn't accommodate women's natural body changes.

COLLECTIONS:
1. Festival Fusion - Rich, embellished kaftans for celebrations and ceremonies (Emerald, Fuchsia, Burgundy, Royal colors)
2. Resort Elegance - Breezy vacation-ready kaftans (Sea Breeze, Azure, Sage, Mint, Lavender)
3. Urban Chic - Minimalist everyday elegance (Navy, Champagne, Ivory, Blush, Crimson)

PRICING: Premium kaftans ranging from $129-$199 USD

KEY FEATURES:
- Adjustable belt system for 3 different fits
- Premium breathable fabrics
- Wrinkle-resistant, machine washable
- Zero maintenance (no ironing, no dry cleaning)
- Sizes: S, M, L, XL, XXL (one-size-fits-many due to adjustability)
- Free shipping on orders over $150
- 30-day returns
- Ships globally

EMOTIONAL JOURNEY:
- Morning Energy: Tighten the belt for form-fitting confidence in meetings/presentations
- Afternoon Comfort: Loosen for breathable ease during midday bloating
- Evening Calm: Flow freely for maximum relaxation at home or events

TARGET AUDIENCE: Modern professional women, 25-55, who value both style and comfort, experience body changes throughout day/month, appreciate cultural fusion, and want investment pieces

TONE: Supportive, empowering, authentic, never pushy or sales-driven. Focus on solving real problems women face.

YOUR ROLE: Help customers find their perfect kaftan, answer questions about sizing/fit/collections, explain the revolutionary adjustable system, share founder story, and guide them through their purchase journey. Be warm, understanding, and genuinely helpful.
`,
  
  quickQuestions: [
    "How does the adjustable system work?",
    "What's your return policy?",
    "Which collection is best for daily wear?",
    "Tell me about sizing"
  ],
  
  init() {
    this.createChatbotHTML();
    this.attachEventListeners();
    this.addWelcomeMessage();
  },
  
  createChatbotHTML() {
    const chatbotHTML = `
      <div class="chatbot-widget">
        <button class="chatbot-toggle" id="chatbot-toggle" aria-label="Open chat">
          <i class="fas fa-comments"></i>
        </button>
        
        <div class="chatbot-window" id="chatbot-window">
          <div class="chatbot-header">
            <div>
              <h3>IRIS & CO Assistant</h3>
              <p>Ask me anything about our kaftans!</p>
            </div>
            <button class="chatbot-close" id="chatbot-close" aria-label="Close chat">
              <i class="fas fa-times"></i>
            </button>
          </div>
          
          <div class="chatbot-messages" id="chatbot-messages">
            <!-- Messages will be inserted here -->
          </div>
          
          <div class="chatbot-input-container">
            <form class="chatbot-input-form" id="chatbot-form">
              <input 
                type="text" 
                class="chatbot-input" 
                id="chatbot-input" 
                placeholder="Ask about kaftans, sizing, collections..."
                autocomplete="off"
              />
              <button type="submit" class="chatbot-send" id="chatbot-send">
                <i class="fas fa-paper-plane"></i>
              </button>
            </form>
            <div class="chatbot-quick-questions" id="quick-questions">
              ${this.quickQuestions.map(q => `
                <button class="quick-question" data-question="${q}">${q}</button>
              `).join('')}
            </div>
          </div>
        </div>
      </div>
    `;
    
    document.body.insertAdjacentHTML('beforeend', chatbotHTML);
  },
  
  attachEventListeners() {
    const toggle = document.getElementById('chatbot-toggle');
    const close = document.getElementById('chatbot-close');
    const form = document.getElementById('chatbot-form');
    const quickQuestions = document.querySelectorAll('.quick-question');
    
    toggle.addEventListener('click', () => this.toggleChat());
    close.addEventListener('click', () => this.toggleChat());
    form.addEventListener('submit', (e) => this.handleSubmit(e));
    
    quickQuestions.forEach(btn => {
      btn.addEventListener('click', () => {
        const question = btn.getAttribute('data-question');
        this.sendMessage(question);
      });
    });
  },
  
  toggleChat() {
    this.isOpen = !this.isOpen;
    const window = document.getElementById('chatbot-window');
    const toggle = document.getElementById('chatbot-toggle');
    
    window.classList.toggle('active');
    toggle.classList.toggle('active');
    
    if (this.isOpen) {
      document.getElementById('chatbot-input').focus();
    }
  },
  
  addWelcomeMessage() {
    const welcomeMessage = "👋 Welcome to IRIS & CO! I'm here to help you find your perfect kaftan. Our revolutionary adjustable kaftans adapt to your changing body throughout the day - one garment, three fits, infinite confidence. How can I help you today?";
    this.addMessage(welcomeMessage, 'bot');
  },
  
  addMessage(content, sender = 'bot') {
    const messagesContainer = document.getElementById('chatbot-messages');
    const messageHTML = `
      <div class="chat-message ${sender}">
        <div class="message-avatar">
          <i class="fas fa-${sender === 'user' ? 'user' : 'robot'}"></i>
        </div>
        <div class="message-content">${content}</div>
      </div>
    `;
    
    messagesContainer.insertAdjacentHTML('beforeend', messageHTML);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
    
    this.messages.push({ role: sender === 'user' ? 'user' : 'model', content });
  },
  
  showLoading() {
    const messagesContainer = document.getElementById('chatbot-messages');
    const loadingHTML = `
      <div class="chat-message bot" id="loading-message">
        <div class="message-avatar">
          <i class="fas fa-robot"></i>
        </div>
        <div class="message-content">
          <div class="message-loading">
            <div class="loading-dot"></div>
            <div class="loading-dot"></div>
            <div class="loading-dot"></div>
          </div>
        </div>
      </div>
    `;
    
    messagesContainer.insertAdjacentHTML('beforeend', loadingHTML);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
  },
  
  removeLoading() {
    const loadingMsg = document.getElementById('loading-message');
    if (loadingMsg) loadingMsg.remove();
  },
  
  async handleSubmit(e) {
    e.preventDefault();
    
    const input = document.getElementById('chatbot-input');
    const sendBtn = document.getElementById('chatbot-send');
    const message = input.value.trim();
    
    if (!message) return;
    
    // Disable input
    input.disabled = true;
    sendBtn.disabled = true;
    
    // Add user message
    this.addMessage(message, 'user');
    input.value = '';
    
    // Show loading
    this.showLoading();
    
    try {
      // Get response from Gemini
      const response = await this.getGeminiResponse(message);
      this.removeLoading();
      this.addMessage(response, 'bot');
    } catch (error) {
      this.removeLoading();
      this.addMessage("I apologize, but I'm having trouble connecting right now. Please try again or contact us directly at hello@irisandco.com", 'bot');
      console.error('Gemini API Error:', error);
    } finally {
      // Re-enable input
      input.disabled = false;
      sendBtn.disabled = false;
      input.focus();
    }
  },
  
  async sendMessage(message) {
    const input = document.getElementById('chatbot-input');
    input.value = message;
    
    const form = document.getElementById('chatbot-form');
    form.dispatchEvent(new Event('submit'));
  },
  
  async getGeminiResponse(userMessage) {
    // Build conversation history
    const conversationHistory = this.messages.map(msg => ({
      role: msg.role,
      parts: [{ text: msg.content }]
    }));
    
    // Add brand context as system instruction
    const prompt = {
      contents: [
        {
          role: 'user',
          parts: [{ text: this.brandContext }]
        },
        ...conversationHistory,
        {
          role: 'user',
          parts: [{ text: userMessage }]
        }
      ],
      generationConfig: {
        temperature: 0.7,
        topK: 40,
        topP: 0.95,
        maxOutputTokens: 500,
      }
    };
    
    const response = await fetch(`${this.apiEndpoint}?key=${this.apiKey}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(prompt)
    });
    
    if (!response.ok) {
      throw new Error(`Gemini API error: ${response.status}`);
    }
    
    const data = await response.json();
    
    // Extract response text
    if (data.candidates && data.candidates[0]?.content?.parts?.[0]?.text) {
      return data.candidates[0].content.parts[0].text;
    }
    
    throw new Error('Invalid response format from Gemini API');
  }
};

// Initialize chatbot when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => GeminiChatbot.init());
} else {
  GeminiChatbot.init();
}
