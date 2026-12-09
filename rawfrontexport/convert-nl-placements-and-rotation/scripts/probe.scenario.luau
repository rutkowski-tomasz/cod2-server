map("maps/mp_box/mp_box.map")
network({ clients = 1, mod = "../nl-infected", gametype = "probe", follow = true })
duration = 3
camera(vector.create(4.8, 1.8, -10.5), vector.create(4.8, 1.1, -15))
