import jarvis.controller.AssignmentController;
import jarvis.dao.AssignmentDAO;
import jarvis.dao.JdbcAssignmentDAO;
import jarvis.model.Assignment;
import jarvis.service.AssignmentService;
import com.sun.net.httpserver.HttpServer;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;

public class Main {

    private static String extractJsonValue(String json, String key) {
        String pattern = "\"" + key + "\"\\s*:\\s*\"?([^\"},]+)\"?";
        java.util.regex.Matcher m = java.util.regex.Pattern.compile(pattern).matcher(json);
        if (m.find())
            return m.group(1).trim();
        return "";
    }

    public static void main(String[] args) throws Exception {
        AssignmentDAO dao = new JdbcAssignmentDAO();
        AssignmentService service = new AssignmentService(dao);
        AssignmentController ctrl = new AssignmentController(service);

        HttpServer server = HttpServer.create(new InetSocketAddress(8080), 0);

        // 1. API Route
        server.createContext("/api/assignments", (exchange -> {
            exchange.getResponseHeaders().add("Access-Control-Allow-Origin", "*");
            exchange.getResponseHeaders().add("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
            exchange.getResponseHeaders().add("Access-Control-Allow-Headers", "Content-Type");

            if ("OPTIONS".equals(exchange.getRequestMethod())) {
                exchange.sendResponseHeaders(204, -1);
                return;
            }

            exchange.getResponseHeaders().add("Content-Type", "application/json");

            String method = exchange.getRequestMethod();
            String response = "";
            int statusCode = 200;

            try {
                if ("GET".equals(method)) {
                    StringBuilder json = new StringBuilder("[");
                    List<Assignment> assignments = ctrl.listAssignments();
                    for (int i = 0; i < assignments.size(); i++) {
                        var a = assignments.get(i);
                        json.append(String.format(
                                "{\"id\":%d, \"subject\":\"%s\", \"title\":\"%s\", \"dueDate\":\"%s\", \"difficultyLevel\":%d, \"priorityScore\":%.4f, \"completed\":%b}",
                                a.getId(), a.getSubject(), a.getTitle(), a.getDueDate(), a.getDifficultyLevel(),
                                a.getPriorityScore(), a.isCompleted()));
                        if (i < assignments.size() - 1)
                            json.append(",");
                    }
                    json.append("]");
                    response = json.toString();

                } else if ("POST".equals(method)) {
                    java.io.InputStream is = exchange.getRequestBody();
                    String jsonPayload = new String(is.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);

                    String subject = extractJsonValue(jsonPayload, "subject");
                    String title = extractJsonValue(jsonPayload, "title");
                    String dueDate = extractJsonValue(jsonPayload, "dueDate");
                    String difficulty = extractJsonValue(jsonPayload, "difficultyLevel");
                    if (difficulty.isEmpty()) {
                        difficulty = extractJsonValue(jsonPayload, "difficulty");
                    }

                    String result = ctrl.createAssignment(subject, title, dueDate, difficulty);

                    if (result.startsWith("Error:")) {
                        statusCode = 400;
                        response = "{\"error\": \"" + result.replace("\"", "\\\"") + "\"}";
                    } else {
                        statusCode = 201;
                        response = "{\"message\": \"" + result.replace("\"", "\\\"") + "\"}";
                    }

                } else if ("DELETE".equals(method)) {
                    String path = exchange.getRequestURI().getPath();
                    String rawId = path.split("/")[3];
                    int id = Integer.parseInt(rawId.replaceAll("[^0-9]", ""));

                    ctrl.deleteAssignment(id);

                    statusCode = 200;
                    response = "{\"message\": \"Assignment deleted!\"}";

                } else if ("PATCH".equals(method)) {
                    String path = exchange.getRequestURI().getPath();
                    String rawId = path.split("/")[3];
                    int id = Integer.parseInt(rawId.replaceAll("[^0-9]", ""));

                    ctrl.markCompleted(id);

                    statusCode = 200;
                    response = "{\"message\": \"Assignment marked complete!\"}";
                }

            } catch (Exception e) {
                e.printStackTrace();
                statusCode = 500;
                response = "{\"error\": \"Internal Server Error\"}";
            }

            exchange.sendResponseHeaders(statusCode, response.getBytes().length);
            OutputStream os = exchange.getResponseBody();
            os.write(response.getBytes());
            os.close();
        }));

        // 2. Upgraded Static File Route
        server.createContext("/", (exchange -> {
            String path = exchange.getRequestURI().getPath();

            if (path.equals("/")) {
                path = "/index.html";
            } else if (!path.contains(".")) {
                // Automatically append .html if the browser asks for a path without an
                // extension
                path = path + ".html";
            }

            Path filePath = Paths.get("static" + path);

            if (Files.exists(filePath)) {
                String contentType = "text/plain";
                if (path.endsWith(".html"))
                    contentType = "text/html";
                else if (path.endsWith(".css"))
                    contentType = "text/css";
                else if (path.endsWith(".js"))
                    contentType = "application/javascript";
                else if (path.endsWith(".png"))
                    contentType = "image/png";
                else if (path.endsWith(".svg"))
                    contentType = "image/svg+xml";

                exchange.getResponseHeaders().set("Content-Type", contentType);

                byte[] bytes = Files.readAllBytes(filePath);
                exchange.sendResponseHeaders(200, bytes.length);
                OutputStream os = exchange.getResponseBody();
                os.write(bytes);
                os.close();
            } else {
                // Send an actual 404 message so it's easier to debug in the future
                String notFound = "404 File Not Found: " + filePath.toString();
                exchange.sendResponseHeaders(404, notFound.getBytes().length);
                OutputStream os = exchange.getResponseBody();
                os.write(notFound.getBytes());
                os.close();
            }
        }));

        server.setExecutor(null);
        server.start();
        System.out.println("Jarvis Server running! Open http://localhost:8080 in your browser.");
    }
}