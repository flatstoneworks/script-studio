# Glossary

## Part I — They Are Coming

### Technical Concepts

**Actuator**

A mechanical component that converts energy into physical movement. In humanoid robots, actuators drive every joint — hips, knees, ankles, shoulders, fingers — and determine how strong, fast, and precise the robot's movements are.

**Artificial Intelligence (AI)**

Software that can perform tasks normally requiring human intelligence, such as recognizing objects, understanding language, or making decisions. In this book, AI refers primarily to the machine learning systems that allow humanoid robots to perceive their environment, interpret instructions, and act autonomously.

**Autocatalysis**

The process by which humanoid robots participate in manufacturing other humanoid robots. This self-reinforcing loop could dramatically accelerate production timelines, since each new robot can help build the next generation faster than human labor alone.

**Brushless Motor**

An electric motor that uses electronic commutation instead of physical brushes, offering higher efficiency, longer lifespan, and better torque-to-weight ratio. Most modern humanoid robots rely on brushless motors for joint actuation.

**Carcinisation**

A pattern in biology where unrelated crustacean species independently evolve toward the crab body plan. Used in this book as an example of convergent evolution — the idea that effective physical forms emerge repeatedly because they solve environmental challenges well.

**Convergent Evolution**

The process by which unrelated species independently develop similar traits in response to similar environmental pressures. In this book, it supports the argument that the humanoid form may be a naturally optimal design for intelligent manipulation of the physical world.

**Depth Camera**

A sensor that captures both a standard image and the distance to each point in the scene, creating a three-dimensional map of the environment. Essential for humanoid robots to navigate spaces, identify objects, and avoid obstacles.

**Force Sensor**

A sensor that measures pressure and resistance, allowing a robot to detect how hard it is gripping an object or how much force is being applied to a surface. Embedded in robotic hands and joints, force sensors enable delicate manipulation — picking up an egg without crushing it.

**General-Purpose Robot**

A robot designed to perform a wide variety of tasks across different environments, rather than being optimized for a single function. Humanoid robots are general-purpose by design: they sacrifice peak performance at any one task in exchange for versatility across many.

**Haptic Feedback**

Technology that transmits the sense of touch through vibrations, pressure, or resistance. In telepresence applications, haptic feedback lets a human operator feel what a remote robot is touching, enabling more precise and intuitive control.

**Humanoid Robot**

A robot built in the approximate shape of a human body — two legs, two arms, a torso, and a head — designed to operate in environments built for people. Unlike industrial robots bolted to factory floors, humanoids can walk through doors, climb stairs, and use human tools.

**Industrial Robot**

A programmable machine designed for a specific manufacturing task, typically a robotic arm mounted to a fixed position on a factory floor. Over 4 million industrial robots operate worldwide, but each is a specialist — it cannot leave its station or adapt to a different job.

**Large Language Model (LLM)**

An AI system trained on massive amounts of text data that can understand and generate human language. LLMs give humanoid robots the ability to receive instructions in plain speech rather than code, and to engage in basic conversation.

**LiDAR**

A sensor that uses laser pulses to measure distances and build detailed 3D maps of the surrounding environment. LiDAR gives humanoid robots 360-degree spatial awareness, complementing cameras in situations where lighting or visual contrast is poor.

**Motion Capture**

A technology that records human movement using sensors or cameras, translating body positions into digital data. Used both to train humanoid robots by demonstration and to enable teleoperation, where a human's movements are mirrored by a remote robot in real time.

**Neural Network**

A computing system inspired by biological brains, consisting of layers of interconnected nodes that process information in parallel. Neural networks are the foundation of most modern AI, including the vision, language, and motor control systems used in humanoid robots.

**NVIDIA Isaac Sim**

A simulation platform developed by NVIDIA that lets engineers train robots in highly realistic virtual environments. Robots can practice thousands of hours of tasks in minutes, testing scenarios that would be dangerous, expensive, or impractical to run in the real world.

**Policy Model**

In robotics, a trained AI model that determines what action a robot should take given its current situation. Humanoid robots typically run two policy models simultaneously: a fast one (100+ Hz) handling reflexes like balance, and a slower one (1-10 Hz) handling planning and decision-making.

**Precision Reducer**

A gearbox that converts a motor's high-speed, low-torque output into slower, more powerful movement. Combined with brushless motors, precision reducers give humanoid robots the strength to lift heavy objects while maintaining fine control for delicate tasks.

**Robot Density**

A metric that measures automation adoption, expressed as the number of robots per 10,000 manufacturing workers in a country. South Korea leads the world at 1,012 — roughly one robot for every ten factory workers.

**Robots-as-a-Service (RaaS)**

A business model where companies lease humanoid robots rather than selling them outright, typically bundled with maintenance, software updates, and support. RaaS lowers the barrier to adoption and was pioneered commercially by Agility Robotics' Digit deployments.

**Simulation / Synthetic Training**

The practice of training robots in virtual environments that replicate real-world physics, rather than requiring physical trial and error. Simulation allows engineers to generate billions of training scenarios overnight and test modifications that would take weeks in a physical lab.

**S-Curve Adoption**

The pattern most technologies follow when spreading through a market: slow early growth, rapid acceleration through the middle phase, then gradual saturation. Humanoid robots are currently at the very bottom of the S-curve, in the slow early phase.

**Teleoperation**

Controlling a robot remotely in real time, typically using a VR headset and motion capture suit so the operator sees through the robot's cameras and moves its limbs by moving their own. Useful for dangerous environments like nuclear facilities or disaster zones.

**The Great Stagnation**

A term popularized by economist Tyler Cowen in his 2011 book, arguing that economic growth slowed from the 1970s onward as earlier sources of easy progress — free land, mass education, powerful new machines — were exhausted. As used in this book, the concept is applied specifically to physical-world innovation: venture capital moved toward software, which offered faster returns, while hardware problems — robotics, energy, transportation — were starved of investment.

**Transformer Architecture**

The neural network design behind most modern AI breakthroughs, including ChatGPT. Transformers process data by learning relationships between all elements in a sequence simultaneously, enabling major advances in language, vision, and robotic control.

**Uncanny Valley**

A concept coined by Japanese roboticist Masahiro Mori in 1970 describing the discomfort people feel when a robot or animation looks almost but not quite human. The phenomenon went from academic theory to mass experience when videos of near-human robots went viral in 2025.

**Vision-Language-Action Model (VLA)**

An AI architecture that integrates visual perception, language understanding, and motor control into a single system. VLAs allow a humanoid robot to see an environment, hear a spoken instruction, and execute the corresponding physical action without needing separate subsystems for each step.

**World Model**

An AI system's internal representation of how the physical world works — how objects move, fall, collide, and interact. World models allow robots to predict the consequences of their actions before executing them, similar to how humans mentally simulate catching a ball before reaching for it.

### Companies & Organizations

**1X Technologies (EVE, NEO)**

Norwegian-American robotics company backed by OpenAI. EVE, their wheeled humanoid, was deployed in security and industrial settings. NEO, their bipedal humanoid launched for pre-order in October 2025 at $20,000, is designed for home use — making it one of the first humanoids marketed directly to consumers.

**Agility Robotics (Digit)**

Oregon-based company that builds Digit, a bipedal robot designed for warehouse logistics. Digit became the first humanoid to generate commercial revenue under a robots-as-a-service model when it was deployed at a GXO Logistics warehouse in Georgia.

**Apptronik (Apollo)**

Austin-based humanoid robotics company spun out of the University of Texas. Apollo uses linear actuators that mimic human muscles. Apptronik partnered with Mercedes-Benz to explore automotive applications in 2024 and began pilot deployments at Jabil manufacturing facilities in early 2025, backed by a $350 million Series A led by B Capital and Google.

**Boston Dynamics (Atlas)**

Originally a spin-off from MIT, now owned by Hyundai. Boston Dynamics is known for decades of advanced legged robotics research. Atlas, their humanoid, transitioned to a fully electric design in 2024 and entered commercial production in partnership with Google DeepMind.

**Clone Robotics (Protoclone)**

A company building humanoid robots using artificial muscles rather than traditional motors, aiming to replicate the human musculoskeletal system. Their Protoclone video went viral in February 2025, accumulating tens of millions of views and triggering widespread uncanny valley reactions.

**Figure AI (Figure 02, Figure 03)**

San Francisco-based humanoid robotics company founded in 2022. Figure 02 was deployed at BMW for automotive production. Figure 03, announced in late 2025, was the company's first humanoid designed for home use. Valued at $39 billion as of September 2025.

**Tesla (Optimus)**

Tesla's humanoid robot program, first announced in 2021. Tesla plans to leverage its manufacturing expertise to mass-produce Optimus at scale, converting its Model S and Model X production lines at the Fremont factory to robot manufacturing in 2026. Target: millions of units per year.

**Unitree (G1, R1)**

Chinese robotics company that disrupted the market with aggressive pricing. The G1 launched at $16,000 in 2024; the R1 dropped to under $6,000 in 2025, making it the most affordable bipedal humanoid ever sold — though at 1.2 meters tall and without working hands, it is a research platform rather than a full-size worker. Deployed at Chinese automakers Nio and Geely.

---

## Part II — The Market

### Technical Concepts & Terms

**4680 Battery Cell**

A cylindrical lithium-ion battery format developed by Tesla, measuring 46 mm in diameter and 80 mm in length. The 4680 offers higher energy density, faster charging, and lower production cost per kilowatt-hour than previous cell designs. Originally developed for electric vehicles, the format's compact size and high capacity make it relevant to humanoid robots, where every kilogram of battery weight affects mobility and operating time.

**Android (robot type)**

A humanoid robot designed to closely resemble a human being in appearance, including realistic skin, facial features, and body proportions. Distinguished from general-purpose humanoids, which are typically utilitarian in design. Companies like Clone Robotics and Realbotix are building androids that blur the line between machine and human likeness, raising questions about the uncanny valley and the social implications of lifelike machines.

**Degrees of Freedom (DoF)**

The number of independent axes along which a robot's joints can move. A higher DoF count allows more complex and fluid motion. The human body has over 200 degrees of freedom. XPENG's Iron robot features nearly 200 DoF; Clone Robotics' Protoclone exceeds 200. Most industrial humanoids operate with 30–60 DoF, sufficient for manipulation and locomotion but far short of full human-like articulation.

**Dojo**

Tesla's proprietary supercomputer project, designed to train neural networks using custom D1 chips rather than relying exclusively on NVIDIA GPUs. First announced in 2019 and operational from July 2023, Dojo was built to process the vast video datasets generated by Tesla's global vehicle fleet for Full Self-Driving development. In August 2025, Tesla shut down the Dojo project; Musk called it "an evolutionary dead end" and redirected resources toward Cortex, a ~50,000 NVIDIA H100 GPU cluster at Gigafactory Texas, and future AI5/AI6 chips. Dojo's significance in this book lies in what it represented: Tesla's ambition to control the entire AI training stack from silicon to software.

**Fertility Rate (Replacement Rate)**

The average number of children born per woman in a population. A fertility rate of 2.1 is considered the replacement level needed to maintain a stable population without immigration. As used in this book, the global decline in fertility rates — South Korea at 0.75 in 2024 (up marginally from a record low of 0.72 in 2023), Japan and China well below replacement — is a central argument for why humanoid robots are needed: there are not enough people to do the work that economies require.

**Foundation Model**

A large AI model trained on broad data that can be adapted to many downstream tasks. In robotics, foundation models like NVIDIA's GR00T provide general capabilities — perception, reasoning, manipulation — that developers can fine-tune for specific applications. Distinguished from task-specific models, which are trained for a single function. The term draws a parallel with large language models like GPT, but applied to physical action in the real world.

**Full Self-Driving (FSD)**

Tesla's autonomous driving system, which processes data from cameras across a global fleet exceeding 9 million vehicles. FSD's neural networks — trained to perceive environments, predict behavior, and make real-time decisions — form the AI backbone that Tesla is adapting for Optimus. The same core challenge applies to both cars and robots: navigating dynamic, unpredictable environments using vision-based perception.

**GDPR (General Data Protection Regulation)**

The European Union's data privacy framework, enacted in 2018. Relevant to humanoid robotics because robots operating in homes, hospitals, and workplaces will collect vast amounts of personal data — visual, audio, biometric. GDPR and equivalent regulations (China's Data Security Law, California's CCPA) create regulatory moats that favor local robotics providers and complicate cross-border deployment.

**Gigafactory**

Tesla's term for its large-scale manufacturing facilities, located in Fremont (California), Shanghai, Berlin, and Austin (Texas). The Shanghai facility has an annual production capacity exceeding 950,000 vehicles and delivered over 916,000 in 2024. Tesla plans to adapt the Gigafactory model for humanoid robot production, sharing production lines and processes between vehicles and robots. The Fremont factory's Model S/X lines are being converted to Optimus production in 2026.

**Hourglass Architecture**

A framework for understanding the emerging structure of the humanoid robotics industry, analogous to the architecture that enabled the internet's growth. Diverse applications sit at the top (warehouses, hospitals, homes). Diverse hardware manufacturers sit at the bottom. In the middle, at the narrow waist, sits a standardized core: shared foundation models, common operating systems, and agreed-upon communication protocols. The concept suggests that value will be created at the edges, not at the center, just as the internet's value came from millions of applications running on TCP/IP, not from the protocol itself.
