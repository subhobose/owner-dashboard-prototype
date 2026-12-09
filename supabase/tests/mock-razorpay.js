// Tiny stand-in for Razorpay's Orders API, for local tests only.
const http = require("http");
http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c));
  req.on("end", () => {
    console.log(req.method, req.url, req.headers.authorization ? "auth" : "noauth", body);
    if (req.method === "POST" && req.url === "/v1/orders") {
      const b = JSON.parse(body || "{}");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "order_" + Math.random().toString(36).slice(2, 12), amount: b.amount, currency: b.currency, receipt: b.receipt, status: "created" }));
    } else { res.writeHead(404); res.end("{}"); }
  });
}).listen(9999, "0.0.0.0");
