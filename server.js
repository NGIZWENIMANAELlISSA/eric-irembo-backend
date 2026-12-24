
const express = require("express");
const cors = require("cors");
const { createClient } = require("@supabase/supabase-js");
const crypto = require("crypto");

const app = express();

app.use(cors({
  origin: [
    "https://ellissaapp.onrender.com"
  ],
  methods: ["GET", "POST", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"]
}));

app.use(express.json({ limit: "2mb" }));

// Supabase connection
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error("Missing Supabase environment variables");
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

// Health check
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "ERIC IREMBO Backend is running"
  });
});

// Verify logged-in user
async function authenticate(req, res, next) {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Login required"
      });
    }

    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data.user) {
      return res.status(401).json({
        success: false,
        message: "Invalid session"
      });
    }

    req.user = data.user;
    next();
  } catch (error) {
    res.status(401).json({ message: "Authentication failed" });
  }
}

// Verify administrator
async function adminOnly(req, res, next) {
  const { data, error } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", req.user.id)
    .single();

  if (error || data?.role !== "admin") {
    return res.status(403).json({
      success: false,
      message: "Administrator access required"
    });
  }

  next();
}

// GET SERVICES
app.get("/api/services", async (req, res) => {
  const { data, error } = await supabase
    .from("services")
    .select("*")
    .eq("is_active", true)
    .order("name");

  if (error) {
    return res.status(500).json({ message: error.message });
  }

  res.json({ success: true, services: data });
});

// REGISTER
app.post("/api/auth/register", async (req, res) => {
  try {
    const {
      full_name,
      phone,
      national_id,
      email,
      password
    } = req.body;

    if (!full_name || !email || !password) {
      return res.status(400).json({
        message: "Full name, email and password are required"
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        message: "Password must contain at least 8 characters"
      });
    }

    const { data, error } = await supabase.auth.signUp({
      email,
      password
    });

    if (error) {
      return res.status(400).json({ message: error.message });
    }

    if (data.user) {
      const { error: profileError } = await supabase
        .from("profiles")
        .upsert({
          id: data.user.id,
          full_name,
          phone: phone || null,
          national_id: national_id || null,
          role: "user"
        });

      if (profileError) {
        return res.status(500).json({
          message: "Account created but profile setup failed"
        });
      }
    }

    res.status(201).json({
      success: true,
      message: "Registration successful. Check your email if confirmation is required.",
      user: data.user,
      session: data.session
    });

  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// LOGIN
app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password
    });

    if (error) {
      return res.status(401).json({ message: error.message });
    }

    res.json({
      success: true,
      user: data.user,
      session: data.session
    });

  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// CURRENT USER
app.get("/api/auth/me", authenticate, async (req, res) => {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", req.user.id)
    .single();

  if (error) {
    return res.status(404).json({ message: "Profile not found" });
  }

  res.json({ success: true, user: data });
});

// SUBMIT APPLICATION
app.post("/api/applications", async (req, res) => {
  try {
    const {
      service_id,
      service_name,
      full_name,
      national_id,
      phone,
      email,
      district,
      sector,
      details
    } = req.body;

    if (!full_name || !phone || !district || !sector) {
      return res.status(400).json({
        message: "Please complete all required fields"
      });
    }

    let userId = null;
    const token = req.headers.authorization?.replace("Bearer ", "");

    if (token) {
      const { data } = await supabase.auth.getUser(token);
      userId = data?.user?.id || null;
    }

    let selectedServiceId = service_id || null;

    if (!selectedServiceId && service_name) {
      const { data: service } = await supabase
        .from("services")
        .select("id")
        .eq("name", service_name)
        .maybeSingle();

      selectedServiceId = service?.id || null;
    }

    const reference = "IR-" +
      new Date().getFullYear() + "-" +
      crypto.randomBytes(4).toString("hex").toUpperCase();

    const { data, error } = await supabase
      .from("applications")
      .insert({
        reference_number: reference,
        user_id: userId,
        service_id: selectedServiceId,
        full_name,
        national_id: national_id || null,
        phone,
        email: email || null,
        district,
        sector,
        details: details || null,
        status: "pending"
      })
      .select()
      .single();

    if (error) {
      return res.status(500).json({ message: error.message });
    }

    res.status(201).json({
      success: true,
      message: "Application submitted successfully",
      reference_number: data.reference_number,
      application: data
    });

  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// TRACK APPLICATION
app.get("/api/applications/track/:reference", async (req, res) => {
  const { data, error } = await supabase
    .from("applications")
    .select("reference_number, status, created_at, service_id")
    .eq("reference_number", req.params.reference)
    .maybeSingle();

  if (error || !data) {
    return res.status(404).json({
      message: "Application not found"
    });
  }

  res.json({ success: true, application: data });
});

// USER APPLICATIONS
app.get("/api/applications/mine", authenticate, async (req, res) => {
  const { data, error } = await supabase
    .from("applications")
    .select("*")
    .eq("user_id", req.user.id)
    .order("created_at", { ascending: false });

  if (error) {
    return res.status(500).json({ message: error.message });
  }

  res.json({ success: true, applications: data });
});

// ADMIN: VIEW ALL APPLICATIONS
app.get(
  "/api/admin/applications",
  authenticate,
  adminOnly,
  async (req, res) => {
    const { data, error } = await supabase
      .from("applications")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      return res.status(500).json({ message: error.message });
    }

    res.json({ success: true, applications: data });
  }
);

// ADMIN: UPDATE APPLICATION STATUS
app.patch(
  "/api/admin/applications/:id",
  authenticate,
  adminOnly,
  async (req, res) => {
    const allowed = [
      "pending",
      "processing",
      "approved",
      "rejected",
      "completed"
    ];

    const { status } = req.body;

    if (!allowed.includes(status)) {
      return res.status(400).json({
        message: "Invalid application status"
      });
    }

    const { data, error } = await supabase
      .from("applications")
      .update({ status })
      .eq("id", req.params.id)
      .select()
      .single();

    if (error) {
      return res.status(500).json({ message: error.message });
    }

    await supabase.from("admin_logs").insert({
      actor_id: req.user.id,
      action: "UPDATE_APPLICATION",
      description: "Updated application status to " + status
    });

    res.json({
      success: true,
      application: data
    });
  }
);

// CONTACT ENDPOINT
app.post("/api/contact", (req, res) => {
  res.status(501).json({
    success: false,
    message: "Contact message storage will be configured next."
  });
});

// 404
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API endpoint not found"
  });
});

const PORT = process.env.PORT || 5000;

app.listen(PORT, "0.0.0.0", () => {
  console.log("ERIC IREMBO Backend running on port " + PORT);
});
